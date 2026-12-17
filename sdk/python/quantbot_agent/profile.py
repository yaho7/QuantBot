"""Trading profile v1 helpers. Optional fields can be omitted, never zero-filled."""

from __future__ import annotations

from dataclasses import asdict, dataclass


def capability(
    key,
    semantic,
    kind,
    title,
    *,
    environment=None,
    scope=None,
    account_id=None,
    includes_manual=None,
    **options,
):
    profile = {"version": 1, "semantic": semantic}
    for name, value in (
        ("environment", environment),
        ("scope", scope),
        ("account_id", account_id),
        ("includes_manual", includes_manual),
    ):
        if value is not None:
            profile[name] = value
    value_type = {
        "metric": "decimal",
        "state": "string",
        "parameter": "decimal",
        "action": "null",
    }.get(kind, "object")
    return {
        "id": key,
        "title": title,
        "kind": kind,
        "value_type": value_type,
        "trading": profile,
        **options,
    }


@dataclass(frozen=True)
class Account:
    account_id: str
    broker: str
    environment: str
    currency: str
    display_name: str
    primary: bool
    source: str

    def item(self, **balances):
        return {"id": self.account_id, "value": {**balances, **asdict(self)}}


@dataclass(frozen=True)
class Fill:
    account_id: str
    order_id: str
    fill_id: str
    instrument_id: str
    side: str
    fill_quantity: str
    fill_price: str
    occurred_at: int
    source: str
    quantity_type: str
    version: int = 1
    fees: str | None = None
    fee_currency: str | None = None
    fee_status: str = "unknown"

    def value(self, **evidence):
        return {**evidence, **{k: v for k, v in asdict(self).items() if v is not None}}
