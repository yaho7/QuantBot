"""Run against an isolated Go executable, never a configured external endpoint."""

import http.cookiejar
import json
import os
import socket
import subprocess
import tempfile
import time
import unittest
import uuid
from urllib.error import URLError
from urllib.request import HTTPCookieProcessor, Request, build_opener


@unittest.skipUnless(
    os.environ.get("QB_TEST_BINARY"), "provide an isolated test executable"
)
class PaperTest(unittest.TestCase):
    def test_real_transport(self):
        from examples.v3.paper_monitor import Agent, PaperMonitor, declarations

        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            address = "127.0.0.1:" + str(sock.getsockname()[1])
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = {k: v for k, v in os.environ.items() if not k.startswith("QB_")}

        def serve():
            process = subprocess.Popen(
                [os.environ["QB_TEST_BINARY"], "serve"],
                env={**env, "QB_DATA_DIR": tmp.name + "/data", "QB_LISTEN": address},
            )
            self.addCleanup(process.wait, 10)
            self.addCleanup(process.terminate)
            return process

        process = serve()
        browser = build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))
        origin = "http://" + address
        headers = {"Origin": origin, "Content-Type": "application/json"}

        def request(path, body=None):
            req = Request(
                origin + "/api/" + path,
                headers={**headers, "Idempotency-Key": uuid.uuid4().hex},
                data=json.dumps(body).encode() if body is not None else None,
            )
            with browser.open(req, timeout=3) as response:
                return json.load(response)

        def wait(check):
            deadline = time.time() + 10
            while time.time() < deadline:
                if check():
                    return
                time.sleep(0.1)
            self.fail("Timed out waiting for paper evidence")

        def ready():
            try:
                return request("auth/setup")["required"]
            except URLError:
                return False

        wait(ready)
        headers["X-CSRF-Token"] = request(
            "auth/setup", {"username": "demo", "password": "paper-fixture-password"}
        )["csrf"]
        created = request("admin/strategies", {"name": "Paper", "mode": "paper"})
        strategy = created["strategy"]["id"]
        config = {
            "endpoint": origin,
            "token": created["credential"]["token"],
            "strategy_id": strategy,
        }
        path = "strategies/" + strategy + "/"
        agent = Agent(config, declarations(), tmp.name + "/test.qb-journal")
        replay = PaperMonitor(agent)
        agent.start()
        self.addCleanup(agent.close)
        replay.step()
        wait(lambda: request("trading/accounts")["totals"])
        wait(lambda: request("trading/feed?view=fills")["rows"])
        self.assertEqual(request("trading/accounts")["totals"][0]["equity"], "10000")

        positions = "trading/feed?view=resources&semantic=strategy_position"
        wait(lambda: request(positions)["rows"])
        self.assertEqual(
            request(positions)["rows"][0]["value"]["market_value"], "200.04"
        )
        self.assertEqual(
            request("trading/accounts")["totals"][0]["buyingPower"], "9799.96"
        )

        def submit(control, value=None, confirm=False):
            # A successful receipt is independent of fresh observed availability.
            wait(
                lambda: any(
                    c["id"] == control and c.get("actual", {}).get("available")
                    for c in request(path + "controls")["controls"]
                )
            )
            result = request(
                path + "commands",
                {"revision": agent.revision, "controlId": control, "input": value},
            )
            target = "commands/" + result["id"]
            if confirm:
                self.assertEqual(result["status"], "confirmation_required")
                self.assertEqual(
                    request(target)["trading"]["scope"], "Strategy position demo:INV"
                )
                request(target + "/confirm", {})
            wait(lambda: request(target)["status"] == "succeeded")

        submit("pause_entries")
        self.assertFalse(replay.entries)
        submit("resume_entries")
        submit("limit", "1")
        self.assertEqual(replay.limit, "1")
        submit("close_position", confirm=True)
        self.assertEqual(replay.quantity, 0)
        wait(lambda: len(request("trading/feed?view=fills")["rows"]) == 2)
        self.assertEqual(
            request("trading/feed?view=fills")["rows"][0]["quality"]["bps"],
            "2.94117647",
        )
        self.assertEqual(
            request("trading/feed?semantic=order_event&status=cancelled")["rows"][0][
                "value"
            ]["filled_quantity"],
            "2",
        )
        wait(lambda: not request(positions)["rows"])
        wait(lambda: request("trading/accounts")["totals"][0]["equity"] == "10003.9")
        self.assertIsNone(agent.last_error)
        agent.close()
        replacement = Agent(config, declarations(), tmp.name + "/test.qb-journal")
        self.addCleanup(replacement.close)
        offline = PaperMonitor(replacement)
        replacement.start()
        wait(lambda: replacement.revision == 2)
        self.assertGreater(replacement.resources["account_snapshot"], 0)
        self.assertFalse(replacement.unresolved())

        # While the platform is down, the simulation must still exit locally.
        process.terminate()
        process.wait(10)
        for _ in range(21):
            offline.step()
        self.assertEqual(offline.quantity, 0)
        self.assertEqual(str(offline.realized), "7.80")
        replacement.close()

        # Restart both sides. Only durable events survive the client restart.
        serve()
        recovered = Agent(config, declarations(), tmp.name + "/test.qb-journal")
        self.addCleanup(recovered.close)
        recovered.start()
        wait(lambda: recovered.revision == 3)
        fills = "trading/feed?view=fills&trace=" + offline.trace
        wait(lambda: len(request(fills)["rows"]) == 3)
        rows = request(fills)["rows"]
        self.assertCountEqual(
            [row["value"]["side"] for row in rows], ["buy", "buy", "sell"]
        )
        self.assertEqual(len({row["value"]["fill_id"] for row in rows}), 3)
        self.assertEqual(len(request("trading/feed?view=fills")["rows"]), 5)
        self.assertFalse(recovered.unresolved())
