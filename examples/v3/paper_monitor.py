"""A self-contained paper replay. No network access except the QuantBot API."""

import json
import logging
import threading
import time
import uuid
from decimal import Decimal
from pathlib import Path

from quantbot_agent import Account, Agent, Fill, capability, now_ms

ACCOUNT = Account(
    "demo:paper",
    "Alpaca (simulation)",
    "paper",
    "USD",
    "Paper desk",
    True,
    "local replay",
)
STOCK = {
    "instrument_id": "demo:ABC",
    "symbol": "ABC",
    "asset_type": "stock",
    "currency": "USD",
    "multiplier": "1",
    "exposure_direction": "positive",
}
INVERSE = {
    "instrument_id": "demo:INV",
    "symbol": "INV",
    "asset_type": "inverse_etf",
    "currency": "USD",
    "multiplier": "1",
    "underlying_id": "demo:ABC",
    "exposure_direction": "negative",
}
ACTIONS = {
    "pause_entries": "Pause new entries",
    "resume_entries": "Resume entries",
    "close_position": "Close paper position",
}
WIDGET = {"suggested": True, "surface": ["strategy"], "default_size": "small"}


def declarations():
    caps = []
    for key in (
        "account_snapshot",
        "allocation",
        "instrument",
        "account_position",
        "strategy_position",
        "reconciliation",
        "order",
        "risk",
        "analysis",
    ):
        caps.append(
            capability(
                key,
                key,
                "resource",
                key.replace("_", " ").title(),
                environment="paper",
                history=True,
                stale_after_seconds=30,
            )
        )
    for key in ("signal", "decision", "order_event", "fill", "incident"):
        caps.append(capability(key, key, "event", key.title(), history=True))
    for key, title in (
        ("market_connection", "Schwab feed · simulated"),
        ("broker_connection", "Alpaca · simulated"),
        ("execution_state", "Local entry policy"),
    ):
        caps.append(
            capability(
                key, key, "state", title, stale_after_seconds=10, presentation=WIDGET
            )
        )
    for key, unit in (
        ("market_age", "ms"),
        ("loop_ms", "ms"),
        ("scan_frequency", "Hz"),
        ("strategy_equity", "USD"),
        ("drawdown", "%"),
    ):
        caps.append(
            capability(
                key,
                key,
                "metric",
                key.replace("_", " ").title(),
                history=True,
                unit=unit,
                presentation=WIDGET,
            )
        )
    caps.append(
        {
            "id": "watchlist",
            "kind": "resource",
            "title": "Candidate ranking",
            "value_type": "object",
            "value_schema": {
                "type": "object",
                "properties": {
                    "symbol": {"type": "string"},
                    "score": {"type": "decimal"},
                    "expected_return": {"type": "decimal"},
                },
            },
            "presentation": {**WIDGET, "default_size": "large"},
        }
    )
    for key, title in ACTIONS.items():
        closing = key == "close_position"
        caps.append(
            capability(
                key,
                key,
                "action",
                title,
                environment="paper",
                account_id=ACCOUNT.account_id,
                writable=True,
                scope="Strategy position demo:INV"
                if closing
                else "This strategy's new entries",
                includes_manual=False,
                risk="high" if closing else "low",
                confirm=closing,
                stale_after_seconds=15,
            )
        )
    caps.append(
        capability(
            "limit",
            "update_parameters",
            "parameter",
            "Candidate limit",
            writable=True,
            constraints={"min": "1", "max": "10", "step": "1"},
            environment="paper",
        )
    )
    return caps


class PaperMonitor:
    """The replay owns its local state. Only these callbacks can modify it."""

    def __init__(self, client):
        self.client = client
        self.lock = threading.Lock()
        self.entries = True
        self.limit = "2"
        self.quantity = 0
        self.tick = 0
        self.last = None
        self.order = None
        self.trace = uuid.uuid4().hex
        self.realized = Decimal(0)
        self.client.handlers.update({key: self.handle for key in [*ACTIONS, "limit"]})

    def handle(self, grant):
        with self.lock:
            key = grant["controlId"]
            if now_ms() >= grant["deadline"] or grant["command"] != key:
                return {"status": "failed", "message": "Local guard rejected command"}
            if key == "close_position":
                if not self.quantity:
                    return {
                        "status": "failed",
                        "message": "No allocated paper position",
                    }
                self.exit("Confirmed paper close", grant["id"])
                self.publish_resources((self.tick - 1) % 30, refresh=True)
            elif key == "limit":
                self.limit = grant["input"]
            else:
                self.entries = key == "resume_entries"
            self.publish_state()
            return {
                "status": "succeeded",
                "message": "Applied to local simulation only",
            }

    def publish_state(self):
        self.client.state("limit", self.limit)
        self.client.state("pause_entries", None, available=self.entries)
        self.client.state("resume_entries", None, available=not self.entries)
        self.client.state("close_position", None, available=bool(self.quantity))
        self.client.state(
            "execution_state", "entries enabled" if self.entries else "exits only"
        )

    def event(self, kind, data, **links):
        self.client.event(
            kind,
            uuid.uuid4().hex,
            {"account_id": ACCOUNT.account_id, "occurred_at": now_ms(), **data},
            associations={"trace_id": self.trace, **links},
        )

    def execute_sample(self, side, size, price, remaining, command_id=None):
        now = now_ms()
        order_id = self.trace + "-" + side
        links = {"order_id": order_id}
        if command_id:
            links["command_id"] = command_id
        quote = {
            "reference_type": "signal",
            "reference_price": "100" if side == "buy" else "102",
            "bid": "99.99" if side == "buy" else "101.99",
            "ask": "100.01" if side == "buy" else "102.01",
            "signal_at": now - 120,
            "submitted_at": now - 85,
            "acknowledged_at": now - 65,
        }
        self.quantity += size if side == "buy" else -size
        self.order = {
            **INVERSE,
            **quote,
            "account_id": ACCOUNT.account_id,
            "order_id": order_id,
            "side": side,
            "status": "partially_filled" if remaining else "filled",
            "requested_quantity": str(4 if side == "buy" else size),
            "filled_quantity": str(self.quantity if side == "buy" else size),
            "average_fill_price": price,
            "raw_status": "paper execution",
        }
        self.event("order_event", self.order, **links)
        fill = Fill(
            ACCOUNT.account_id,
            order_id,
            uuid.uuid4().hex,
            INVERSE["instrument_id"],
            side,
            str(size),
            price,
            now,
            "paper",
            "incremental",
        )
        data = fill.value(**INVERSE, **quote)
        if side == "sell":
            pnl = (Decimal(price) - Decimal("100.02")) * size
            self.realized += pnl
            data["realized_pnl"] = str(pnl)
        self.event("fill", data, **links)

    def exit(self, reason, command_id=None):
        if self.order and self.order["status"] == "partially_filled":
            # End the unfilled part of the simulated entry before reporting the exit.
            self.event(
                "order_event",
                {
                    **self.order,
                    "status": "cancelled",
                    "raw_status": "paper remainder cancelled",
                },
                order_id=self.order["order_id"],
                command_id=command_id,
            )
        self.event(
            "decision",
            {
                **INVERSE,
                "decision": "sell",
                "reason": reason,
                "strategy_version": "paper-1",
            },
        )
        self.event("signal", {**INVERSE, "decision": "sell", "reason": reason})
        self.execute_sample("sell", self.quantity, "101.97", False, command_id)

    def step(self):
        start = time.monotonic()
        with self.lock:
            phase = self.tick % 30
            self.tick += 1
            if phase == 0 and self.entries and not self.quantity:
                self.trace = uuid.uuid4().hex
                self.event(
                    "signal",
                    {
                        **INVERSE,
                        "decision": "buy",
                        "reason": "Recorded downward scenario",
                    },
                )
                self.event(
                    "decision",
                    {
                        **INVERSE,
                        "decision": "buy",
                        "market_direction": "negative",
                        "timeframes": "1m down, 5m down",
                        "reason": "Local risk check passed",
                        "model_version": "fixture-1",
                        "score": "82",
                        "confidence": "0.71",
                    },
                )
                self.execute_sample("buy", 2, "100.02", True)
            if phase == 5 and self.quantity == 2:
                self.execute_sample("buy", 2, "100.02", False)
            if phase == 8 and self.quantity:
                self.event(
                    "decision",
                    {
                        **INVERSE,
                        "decision": "hold",
                        "reason": "Recorded trend remains negative",
                    },
                )
            if phase in (10, 13):
                self.event(
                    "incident",
                    {
                        "code": "market_stale",
                        "severity": "warning",
                        "status": "open" if phase == 10 else "resolved",
                    },
                )
            if phase == 20 and self.quantity:
                self.exit("Recorded trend reversal")
            self.publish_state()
            self.publish_resources(phase)
            self.client.metric(
                "loop_ms", format((time.monotonic() - start) * 1000, ".3f")
            )
            if self.last is not None:
                self.client.metric(
                    "scan_frequency", format(1 / (start - self.last), ".3f")
                )
            self.last = start

    def publish_resources(self, phase, *, refresh=False):
        agent = self.client
        equity = str(Decimal(10000) + self.realized)
        market_value = self.quantity * Decimal("100.02")
        cash = str(Decimal(equity) - market_value)
        position = {
            "account_id": ACCOUNT.account_id,
            **INVERSE,
            "position_id": "allocated-1",
            "direction": "long",
            "quantity": str(self.quantity),
            "market_value": str(market_value),
            "average_cost": "100.02",
            "price": "100.02",
            "reason": "Paper replay",
        }

        def snapshot(key, value):
            agent.snapshot(
                key,
                [
                    {
                        "id": value.get("order_id", "sample"),
                        "value": value,
                        "associations": {"trace_id": self.trace},
                    }
                ]
                if value
                else [],
            )

        if refresh or phase % 5 == 0:
            agent.snapshot(
                "instrument",
                [{"id": i["instrument_id"], "value": i} for i in (STOCK, INVERSE)],
            )
            agent.snapshot(
                "account_snapshot",
                [
                    ACCOUNT.item(
                        equity=equity,
                        cash=cash,
                        buying_power=cash,  # This simulation has no margin.
                        market_value=str(market_value),
                        broker_status="connected",
                        daily_pnl=str(self.realized),
                        risk_status="normal",
                        synced_at=now_ms(),
                    )
                ],
            )
            snapshot(
                "allocation",
                {
                    "account_id": ACCOUNT.account_id,
                    "allocated": "10000",
                    "currency": "USD",
                    "equity": equity,
                    "pnl": str(self.realized),
                    "framework": "LumiBot simulation",
                    "strategy_version": "paper-1",
                },
            )
            snapshot(
                "analysis",
                {
                    "strategy_status": "running",
                    "market_direction": "negative",
                    "model_version": "fixture-1",
                    "score": "82",
                    "expected_return": "0.012",
                },
            )
            snapshot(
                "reconciliation",
                {
                    "account_id": ACCOUNT.account_id,
                    **INVERSE,
                    "broker_quantity": str(self.quantity),
                    "strategy_quantity": str(self.quantity),
                    "difference": "0",
                    "status": "consistent",
                    "allow_open": self.entries,
                    "allow_reduce": True,
                    "locked": False,
                },
            )
            snapshot(
                "risk",
                {
                    "account_id": ACCOUNT.account_id,
                    "status": "normal",
                    "allow_open": self.entries,
                    "allow_reduce": True,
                    "locked": False,
                },
            )
            agent.snapshot(
                "watchlist",
                [
                    {
                        "id": symbol,
                        "value": {
                            "symbol": symbol,
                            "score": score,
                            "expected_return": pred,
                        },
                    }
                    for symbol, score, pred in [
                        ("INV", "82", "0.012"),
                        ("ABC", "18", "-0.011"),
                    ][: int(Decimal(self.limit))]
                ],
            )
        snapshot(
            "account_position",
            {**position, "ownership": "account"} if self.quantity else None,
        )
        snapshot(
            "strategy_position",
            {**position, "ownership": "strategy"} if self.quantity else None,
        )
        snapshot(
            "order",
            self.order
            if self.order and self.order["status"] == "partially_filled"
            else None,
        )
        agent.state("market_connection", "stale" if 10 <= phase < 13 else "connected")
        agent.state("broker_connection", "connected")
        agent.metric("market_age", "3100" if 10 <= phase < 13 else "18")
        agent.metric("strategy_equity", equity)
        agent.metric("drawdown", "0")
        common = {"accountId": ACCOUNT.account_id, "currency": "USD"}
        agent.report("equity", {**common, "value": equity, "drawdown": "0"})
        agent.report(
            "performance",
            {**common, "dailyPnl": str(self.realized), "totalPnl": str(self.realized)},
        )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    monitor = PaperMonitor(
        Agent(
            json.loads(Path("quantbot.json").read_text()),
            declarations(),
            "paper.qb-journal",
        )
    )
    monitor.client.start()
    try:
        while True:
            monitor.step()
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        monitor.client.close()
