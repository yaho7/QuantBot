"""Optional LumiBot lifecycle adapter. No broker access or execution callbacks.

Attach this observer to your Strategy in initialize. Call observe() from
on_trading_iteration with values your local strategy already measured.
"""

import logging
from time import monotonic

from quantbot_agent import Agent, capability

log = logging.getLogger(__name__)


class IterationObserver:
    def __init__(self, config, journal):
        declarations = [
            capability(
                key,
                key,
                "metric",
                title,
                unit=unit,
                history=True,
                presentation={"suggested": True, "surface": ["strategy"]},
            )
            for key, title, unit in [
                ("loop_ms", "Strategy iteration", "ms"),
                ("scan_frequency", "Scan frequency", "Hz"),
                ("scan_count", "Instruments scanned", "count"),
                ("market_age", "Market data age", "ms"),
            ]
        ]
        self.agent = Agent(config, declarations, journal, mode="paper").start()
        self.previous = None

    def observe(self, started, scanned, market_age_ms=None):
        values = {
            "loop_ms": format((monotonic() - started) * 1000, ".3f"),
            "scan_count": str(scanned),
        }
        if market_age_ms is not None:
            values["market_age"] = str(market_age_ms)
        if self.previous is not None and started > self.previous:
            values["scan_frequency"] = format(1 / (started - self.previous), ".3f")
        self.previous = started
        for key, value in values.items():
            if not self.agent.metric(key, value):
                log.warning("Observation queue full")

    def close(self):
        self.agent.close()
