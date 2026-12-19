"""Small, SDK-optional HTTP client. No transport calls on the strategy thread."""

import json
import logging
import os
import random
import re
import sqlite3
import threading
import time
import uuid
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

log = logging.getLogger(__name__)
DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def now_ms():
    return time.time_ns() // 1_000_000


def _encode(value):
    return json.dumps(value, allow_nan=False, separators=(",", ":"), sort_keys=True)


def _intent(command):
    # Claim starts a fresh execution deadline. Only compare immutable fields.
    return _encode(
        {
            key: command[key]
            for key in (
                "id",
                "strategyId",
                "instanceId",
                "bootId",
                "revision",
                "controlId",
                "input",
            )
        }
    )


class ProtocolError(Exception):
    def __init__(self, code, transient=False):
        super().__init__(code)
        self.code, self.transient = code, transient


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Agent:
    """One local journal per strategy. Call start after installing handlers."""

    def __init__(self, config, capabilities, journal, *, mode="paper", capacity=4096):
        self.endpoint = config["endpoint"].rstrip("/")
        url = urlsplit(self.endpoint)
        if (
            not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
            or not (
                url.scheme == "https"
                or url.scheme == "http"
                and url.hostname in ("localhost", "127.0.0.1", "::1")
            )
        ):
            raise ValueError("Use HTTPS or loopback HTTP")
        if not url.path:
            self.endpoint += "/api/agent"
        self.expected = config.get("strategy_id")
        self.token = config["token"]
        self.user_agent = str(config.get("user_agent") or DEFAULT_USER_AGENT).strip()
        self.interval = int(config.get("heartbeat_seconds", 3))
        if (
            not self.token
            or not 1 <= self.interval <= 15
            or capacity < 1
            or mode not in ("paper", "live")
        ):
            raise ValueError("Invalid configuration")
        self.mode, self.capacity = mode, capacity
        self.capabilities = json.loads(_encode(capabilities))
        self._dispatch = {
            cap["id"]: cap.get("command") or cap["id"] for cap in self.capabilities
        }
        self.boot = uuid.uuid4().hex
        self.session = None
        self.revision = 0
        self.resources = {}
        self.last_error = None
        self.handlers = {}
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._ready = threading.Event()
        self._threads = []
        self.resync_required = set()
        self._pending = {}
        # Serialize short local transactions only. No network I/O while locked.
        fd = os.open(journal, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            os.fchmod(fd, 0o600)
        finally:
            os.close(fd)
        self.db = sqlite3.connect(journal, check_same_thread=False)
        self.db.executescript("""
          PRAGMA synchronous=FULL;
          CREATE TABLE IF NOT EXISTS identity (name TEXT PRIMARY KEY,value TEXT);
          CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY,body TEXT,error TEXT);
          CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY,boot TEXT,claim_key TEXT,phase TEXT,receipt TEXT);
        """)
        self._bind("endpoint", self.endpoint)
        self._bind("mode", mode)
        if self.expected:
            self._bind("strategy", self.expected)
        with self.db:
            for cid, body in self.db.execute(
                "SELECT id,receipt FROM commands WHERE phase NOT IN ('done','review')"
            ).fetchall():
                self._quarantine(cid, body)
        if self.unresolved():
            log.warning("Prior command requires local reconciliation")

    def _quarantine(self, cid, body=None):
        # Preserve local evidence, never recover an execution permit across boots.
        evidence = json.loads(body) if body else {}
        evidence.pop("permit", None)
        self.db.execute(
            "UPDATE commands SET phase='review',receipt=? WHERE id=?",
            (_encode(evidence), cid),
        )

    def _bind(self, name, value):
        with self._lock, self.db:
            self.db.execute("INSERT OR IGNORE INTO identity VALUES(?,?)", (name, value))
            if (
                self.db.execute(
                    "SELECT value FROM identity WHERE name=?", (name,)
                ).fetchone()[0]
                != value
            ):
                raise ProtocolError("wrong_journal")

    def unresolved(self):
        with self._lock:
            return [
                row[0]
                for row in self.db.execute(
                    "SELECT id FROM commands WHERE phase='review'"
                )
            ]

    def _http(self, method, path, body=None, key=None, *, credential=None):
        headers = {
            "Authorization": "Bearer " + (credential or self.session),
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": self.user_agent,
        }
        if key:
            headers["Idempotency-Key"] = key
        request = Request(
            self.endpoint + "/" + path,
            headers=headers,
            method=method,
            data=None if body is None else _encode(body).encode(),
        )
        try:
            with build_opener(_NoRedirect).open(request, timeout=6) as response:
                data = json.loads(response.read(2**20))
        except HTTPError as exc:
            try:
                code = json.loads(exc.read(8192)).get("code", "http_" + str(exc.code))
            except (ValueError, AttributeError):
                code = "http_" + str(exc.code)
            if not isinstance(code, str) or not re.fullmatch(
                r"[a-z][a-z_0-9]{0,63}", code
            ):
                code = "http_" + str(exc.code)
            raise ProtocolError(code, exc.code == 429 or exc.code >= 500) from None
        except (OSError, HTTPException, ValueError):
            raise ProtocolError("transport", True) from None
        if isinstance(data, dict) and data.get("rejected"):
            raise ProtocolError("records_rejected")
        return data

    def _connect(self):
        identity = self._http(
            "POST", "session", {"bootId": self.boot}, credential=self.token
        )
        if identity["mode"] != self.mode or (
            self.expected and self.expected != identity["strategyId"]
        ):
            raise ProtocolError("unexpected_strategy_or_mode")
        self._bind("strategy", identity["strategyId"])
        self.strategy_id = identity["strategyId"]
        self.instance_id = identity["instanceId"]
        self.session = identity["session"]
        if self.revision != identity["revision"] or not self._ready.is_set():
            registration = self._http(
                "PUT",
                "capabilities",
                {"revision": identity["revision"], "capabilities": self.capabilities},
            )
            self.revision = registration["revision"]
            self.resources = registration["resourceRevisions"]
        self._ready.set()
        return identity.get("renewAt") or identity["expiresAt"]

    def _heartbeat(self):
        renew = 0
        while not self._stop.is_set():
            if not self._ready.is_set() or time.time() >= renew:
                renew = self._connect()
            self._http("PUT", "heartbeat")
            self._stop.wait(self.interval)

    def _run(self, work):
        delay = 0.25
        while not self._stop.is_set():
            try:
                if work != self._heartbeat and not self._ready.wait(0.2):
                    continue
                work()
                delay = 0.25
            except ProtocolError as exc:
                self.last_error = exc.code
                log.warning("QuantBot %s: %s", work.__name__, exc.code)
                if exc.code in ("session_expired", "registry_changed"):
                    self._ready.clear()
                elif not exc.transient:
                    if work == self._heartbeat:
                        self._ready.clear()
                    return
                self._stop.wait(random.uniform(delay / 2, delay))
                delay = min(15, delay * 2)
            except (KeyError, TypeError, ValueError, sqlite3.Error) as exc:
                self.last_error = type(exc).__name__
                log.error("QuantBot %s stopped: %s", work.__name__, self.last_error)
                return

    def start(self):
        if self._threads or self._stop.is_set():
            raise RuntimeError("Agent already started or closed")
        for task in (self._heartbeat, self._flush, self._commands):
            if task == self._commands and not self.handlers:
                continue
            thread = threading.Thread(
                target=self._run,
                args=(task,),
                daemon=True,
                name="quantbot" + task.__name__,
            )
            self._threads.append(thread)
            thread.start()
        return self

    def close(self):
        self._stop.set()
        for thread in self._threads:
            thread.join(8)
        if any(thread.is_alive() for thread in self._threads):
            raise TimeoutError("Agent callback or connection still active")
        self.db.close()

    def _queue(self, kind, key, body):
        raw = _encode(body)
        if len(raw) > 500000:
            raise ValueError("Observation too large")
        with self._lock:
            if (
                len(self._pending) >= min(256, self.capacity)
                and (kind, key) not in self._pending
            ):
                return False
            self._pending[kind, key] = json.loads(raw)
            return True

    def state(self, key, value, *, available=True, reason=""):
        return self._queue(
            "state",
            key,
            {
                "id": key,
                "value": value,
                "observedAt": now_ms(),
                "available": available,
                "reason": reason,
            },
        )

    def metric(self, key, value):
        return self._queue(
            "reports",
            key,
            {
                "id": uuid.uuid4().hex,
                "capabilityId": key,
                "value": value,
                "observedAt": now_ms(),
            },
        )

    def report(self, kind, data):
        if kind in ("fill", "order", "risk", "alert"):
            raise ValueError("Use durable event() for critical records")
        return self._queue(
            "standard",
            kind,
            {
                "id": uuid.uuid4().hex,
                "kind": kind,
                "data": data,
                "observedAt": now_ms(),
            },
        )

    def event(self, key, record_id, value, *, associations=None, observed_at=None):
        body = _encode(
            {
                "id": record_id,
                "capabilityId": key,
                "value": value,
                "associations": associations or {},
                "observedAt": observed_at or value.get("occurred_at") or now_ms(),
            }
        )
        if len(body) > 500000:
            raise ValueError("Event too large")
        with self._lock, self.db:
            if (
                self.db.execute("SELECT count(*) FROM events").fetchone()[0]
                >= self.capacity
            ):
                raise BufferError("Journal full. Retain evidence in the local ledger.")
            self.db.execute("INSERT INTO events(body) VALUES(?)", (body,))

    def snapshot(self, key, items):
        return self._queue(
            "resources",
            key,
            {"mode": "snapshot", "items": items, "observedAt": now_ms()},
        )

    def patch(self, key, *, upsert=None, delete=None):
        # Never coalesce patches. A busy caller must retain its delta or send a full snapshot.
        with self._lock:
            if ("resources", key) in self._pending or len(self._pending) >= min(
                256, self.capacity
            ):
                return False
            encoded = _encode(
                {
                    "mode": "patch",
                    "upsert": upsert or [],
                    "delete": delete or [],
                    "observedAt": now_ms(),
                }
            )
            if len(encoded) > 500000:
                raise ValueError("Patch too large")
            self._pending["resources", key] = json.loads(encoded)
            return True

    def _flush(self):
        with self._lock:
            event = self.db.execute(
                "SELECT seq,body FROM events WHERE error IS NULL ORDER BY seq LIMIT 1"
            ).fetchone()
            batch = list(self._pending.items())[:16]
        if event:
            seq, body = event
            error = None
            try:
                self._http(
                    "POST",
                    "events",
                    {"revision": self.revision, "records": [json.loads(body)]},
                )
            except ProtocolError as exc:
                if exc.code not in (
                    "http_422",
                    "records_rejected",
                    "http_400",
                    "http_413",
                ):
                    raise
                self.last_error = error = exc.code
                log.error("Rejected evidence retained in journal at seq %d", seq)
            with self._lock, self.db:
                if error:
                    self.db.execute(
                        "UPDATE events SET error=? WHERE seq=?", (error, seq)
                    )
                else:
                    self.db.execute("DELETE FROM events WHERE seq=?", (seq,))
        for (kind, key), item in batch:
            if self._stop.is_set():
                return
            try:
                if kind == "resources":
                    item.setdefault("key", uuid.uuid4().hex)
                    item.setdefault("resourceRevision", self.resources.get(key, 0))
                    item.setdefault("revision", self.revision)
                    request = {k: v for k, v in item.items() if k != "key"}
                    result = self._http("PUT", "resources/" + key, request, item["key"])
                    self.resources[key] = result["resourceRevision"]
                    self.resync_required.discard(key)
                elif kind == "state":
                    self._http(
                        "PUT", "state", {"revision": self.revision, "states": [item]}
                    )
                elif kind == "standard":
                    self._http("POST", "reports", {"records": [item]})
                else:
                    self._http(
                        "POST",
                        "reports",
                        {"revision": self.revision, "records": [item]},
                    )
            except ProtocolError as exc:
                if exc.transient or exc.code == "session_expired":
                    raise
                if exc.code == "registry_changed":
                    item.pop("resourceRevision", None)
                    item.pop("revision", None)
                    item.pop("key", None)
                    raise
                self.last_error = exc.code
                log.warning("Observation rejected: %s", exc.code)
                if exc.code in (
                    "resource_revision_conflict",
                    "resource_snapshot_required",
                ):
                    self.resync_required.add(key)
                    self._ready.clear()
            with self._lock:
                if self._pending.get((kind, key)) is item:
                    del self._pending[kind, key]
        if not batch and not event:
            self._stop.wait(0.1)

    def _commands(self):
        with self._lock:
            pending = self.db.execute(
                "SELECT id,receipt FROM commands WHERE phase='receipt' LIMIT 1"
            ).fetchone()
            claiming = self.db.execute(
                "SELECT id,claim_key,receipt FROM commands WHERE phase='claiming' LIMIT 1"
            ).fetchone()
        if pending:
            cid, receipt = pending
            try:
                self._http("POST", "commands/" + cid + "/result", json.loads(receipt))
            except ProtocolError as exc:
                if exc.transient or exc.code == "session_expired":
                    raise
                with self._lock, self.db:
                    self._quarantine(cid, receipt)
                self.last_error = exc.code
                log.warning("Receipt requires reconciliation: %s", exc.code)
                return
            with self._lock, self.db:
                self.db.execute(
                    "UPDATE commands SET phase='done',receipt=NULL WHERE id=?", (cid,)
                )
            return
        if claiming:
            self._claim(*claiming)
            return
        for cmd in self._http("GET", "commands?wait=2"):
            if self._stop.is_set() or cmd["controlId"] not in self.handlers:
                continue
            if (
                not re.fullmatch("[a-zA-Z0-9_-]{1,128}", cmd["id"])
                or cmd["strategyId"] != self.strategy_id
                or cmd["instanceId"] != self.instance_id
                or cmd["bootId"] != self.boot
                or cmd["revision"] != self.revision
            ):
                raise ProtocolError("invalid_target")
            intent = _intent(cmd)
            key = uuid.uuid4().hex
            with self._lock, self.db:
                created = self.db.execute(
                    "INSERT OR IGNORE INTO commands VALUES(?,?,?,'claiming',?)",
                    (cmd["id"], self.boot, key, intent),
                )
            if created.rowcount:
                self._claim(cmd["id"], key, intent)
                return
        self._stop.wait(0.2)

    def _claim(self, cid, key, intent):
        try:
            grant = self._http("POST", "commands/" + cid + "/claim", key=key)
            if not isinstance(grant, dict):
                raise ProtocolError("invalid_grant")
            permit = grant.pop("permit", None)
            expected = json.loads(intent)
            control = expected["controlId"]
            if (
                not isinstance(permit, str)
                or len(permit) != 32
                or grant.get("status") != "executing"
                or type(grant.get("deadline")) is not int
                or not expected.keys() <= grant.keys()
                or grant.get("command") != self._dispatch.get(control, control)
                or _intent(grant) != intent
            ):
                raise ProtocolError("invalid_grant")
        except ProtocolError as exc:
            if exc.transient or exc.code == "session_expired":
                raise
            with self._lock, self.db:
                self._quarantine(cid, intent)
            self.last_error = exc.code
            log.warning("Claim requires reconciliation: %s", exc.code)
            return
        with self._lock, self.db:
            self.db.execute("UPDATE commands SET phase='executing' WHERE id=?", (cid,))
        if (
            self._stop.is_set()
            or now_ms() >= grant["deadline"]
            or grant["revision"] != self.revision
        ):
            result = {
                "status": "failed",
                "message": "Local deadline or revision check failed",
            }
        else:
            try:
                result = self.handlers[grant["controlId"]](grant)
                if result["status"] not in ("succeeded", "failed", "unknown"):
                    raise ValueError("Invalid receipt")
                if (
                    len(_encode(result)) > 48000
                    or len(result.get("message", "").encode()) > 1024
                    or set(result) - {"status", "message", "data"}
                ):
                    raise ValueError("Invalid callback response")
            except Exception:  # noqa: BLE001 - callback failure cannot prove non-execution
                result = {
                    "status": "unknown",
                    "message": "Local outcome requires reconciliation",
                }
        with self._lock, self.db:
            self.db.execute(
                "UPDATE commands SET phase='receipt',receipt=? WHERE id=?",
                (_encode({**result, "permit": permit}), cid),
            )
