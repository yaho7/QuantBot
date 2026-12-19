# Trading profile v1

QuantBot displays observations from external strategies. The Agent owns broker credentials, execution, risk checks, ownership, reconciliation and any model or forecast. See [Agent transport](AGENT_PROTOCOL.md) for sessions and [browser queries](API.md#trading-monitor) for reads.

## Try the paper replay

Use a separate data directory. From the repository root, start the embedded UI and API.

```sh
QB_DATA_DIR="$(mktemp -d)" QB_LISTEN=127.0.0.1:8888 go run ./cmd/quantbot serve
```

Open [the local console](http://127.0.0.1:8888), initialize the administrator and create a **paper** strategy in Administration → Strategies. In another terminal at the repository root, save its [local configuration](INTEGRATION.md#local-agent-configuration) in a private directory as `quantbot.json`. Provide the endpoint, strategy_id and Token from the API dialog. The replay uses a normal paper strategy credential with control, report and command scopes. A temporary Sandbox key belongs to the separate protocol test.

```sh
repo="$PWD"
cd /path/to/private-directory
chmod 600 quantbot.json
PYTHONPATH="$repo/sdk/python" python3 "$repo/examples/v3/paper_monitor.py"
```

The [replay](../examples/v3/paper_monitor.py) runs once per second with a 30-step scenario. It sends simulated Schwab feed and Alpaca broker states, stocks and an inverse ETF, candidate rankings, decisions, a partial buy followed by a second fill, a hold, a stale feed and recovery, and a sale on trend reversal. The replay uses a cash account with no margin. All prices and decisions are fixtures. Restarting it resets simulated balances and positions. The local journal preserves evidence delivery and execution history, not the simulated broker book.

1. Check the overview. It groups current balances by environment and currency. The chart needs matching equity reports and enough common time buckets to draw a line.
2. Select an account on Accounts to filter allocations, positions, differences, risk, reports and instruments. A broker position and an allocation can describe the same exposure. Never sum those tables.
3. In Orders and fills, compare the open order, order history and fills. Select a trace or order ID in details to follow explicit links within a strategy. The activity view retains corrections.
4. In the strategy controls, pause new entries, resume, change the candidate limit and confirm a close while a position exists. Pausing leaves an existing order and exits alone. A confirmed paper close cancels any simulated remainder and sells only the allocated units. Check the receipt, reported state and audit separately.
5. Stop with Ctrl-C. Keep the journal for the next boot of this same strategy. Use another directory for another strategy.

## Declare before sending

Register the entire registry using the current session revision. An example registry fragment follows. Add the other declarations your process needs in the same request.

```json
[
  {"id":"balance","title":"Cash account","kind":"resource","value_type":"object","history":true,"stale_after_seconds":30,"trading":{"version":1,"semantic":"account_snapshot","environment":"paper"}},
  {"id":"executions","title":"Fills","kind":"event","value_type":"object","history":true,"trading":{"version":1,"semantic":"fill"}}
]
```

The [envelope schema](../internal/server/schemas/agent.json) describes `trading`. The [v1 object schema](../internal/control/trading.json) is served at `GET /api/agent/schemas/trading.json`. Validate a resource item or event value against its semantic under `$defs`. Standard objects have a closed field set. Do not also send a custom value_schema. For an application-specific widget such as the example watchlist, use a normal capability with your own schema. The [kind and semantic registry](../internal/control/trading.go) also covers state, metric, action and parameter capabilities.

| Kind | Semantics |
| --- | --- |
| Resource | account_snapshot, allocation, instrument, account_position, strategy_position, order, reconciliation, risk, analysis, execution_quality |
| Event | signal, decision, order_event, fill, cash_flow, incident |
| State | market_connection, broker_connection, execution_state, risk, reconciliation |
| Action | pause_entries, resume_entries, pause_strategy, update_parameters, cancel_orders, close_position, close_all, reconcile, refresh_snapshot, reset_error |
| Parameter | update_parameters |

### Accounts and history

Use a stable namespaced account ID such as `demo:paper`, shared by all reporters of one account. Use one item per account in the balance collection. Send a full snapshot, then ordered patches with the last acknowledged resource revision and a fresh idempotency key per change. Use the same key and body to retry. On a revision conflict, read resourceRevisions on registration and publish a fresh full snapshot.

```json
{"id":"demo:paper","value":{"account_id":"demo:paper","display_name":"Paper desk","broker":"Demo","source":"ledger","environment":"paper","currency":"USD","primary":true,"equity":"10000.12","cash":"9200.12","synced_at":1794643200000}}
```

Replace sample times with actual UTC milliseconds. Keep amount and quantity values as decimal strings. Omit unavailable optional fields. Account snapshots require an environment matching the strategy. Any environment set on other declarations must also match. A fixed account_id on an object declaration restricts its values. A source declaring `primary` is an Agent assertion. Only give credentials to trusted reporters.

The grouping key is (environment, account_id). One fresh primary with equity is required. Conflicting currencies or brokers, multiple primaries, no primary, stale data, and explicitly partial or unknown completeness exclude the account. The UI retains the sources and reason. Totals include only current accounts and omit incomplete cash, buying power or daily P&L fields. No exchange rates are inferred. Allocated capital is separate.

Send a matching standard `equity` report using the same instance, `data.accountId`, `data.currency` and decimal `data.value` for historical charts. Current source selection also applies to the historical window. Only buckets with a closing sample for every included account contribute. Change is relative to the first common close and includes deposits and withdrawals. Drawdown uses the running positive peak within the window. Source changes can change the series.

### Execution evidence

Submit the following record inside a declared events request. Each fill has its own identity even if several refer to the same order.

```json
{"id":"execution-1-v1","capabilityId":"executions","observedAt":1794643200000,"associations":{"trace_id":"run7"},"value":{"account_id":"demo:paper","instrument_id":"demo:INV","order_id":"order7","fill_id":"execution-1","side":"buy","fill_price":"100.02","fill_quantity":"2","quantity_type":"incremental","source":"paper","occurred_at":1794643200000,"version":1,"reference_type":"signal","reference_price":"100","multiplier":"1","currency":"USD"}}
```

- Keep the same record ID, payload, observation time and associations across retries, including after reboot. A correction such as a late fee uses a new record ID, the same fill ID, a higher integer version and the complete corrected value. Include fee_currency with fees. The fill view selects the highest version per strategy, account and fill ID before filtering. Different strategies can independently report the same execution. Do not sum their reports blindly.
- Use an order resource for the current open set and order_event for transitions. A cumulative filled quantity, an order status and a command receipt each describe a different fact. None proves a separate incremental fill. Send explicit parent_order_id, trade_id, decision_id, signal_id, position_id, command_id and trace_id links where known. Avoid deriving associations from a ticker.
- Slippage in basis points uses (fill price − reference price) × 10,000 / reference price for buys and the opposite sign for sells. Positive means adverse. Only incremental fills with a named positive benchmark qualify. Monetary impact also requires multiplier and currency. Timing metrics require ordered timestamps. Each page groups by strategy, account, instrument, currency and benchmark. Mean, median and nearest-rank percentiles are per eligible observation, rounded for display to at most eight places. For a whole-period rate, send the Agent's execution_quality resource and document its measurement window in the source field.
- Scores, probabilities, predictions and realized outcomes are separate fields. The server does not generate predictions or evaluate trading rules. Use [incident notifications](NOTIFICATIONS.md) for conditions measured by the Agent.

## Optional Python client

Use the repository package on PYTHONPATH as above, or run `python3 -m pip install ./sdk/python` in a virtual environment. The [client](../sdk/python/quantbot_agent/client.py) uses the Python 3.9+ standard library, POSIX file permissions and SQLite. No broker or strategy framework is required. Use one private journal per endpoint, mode and strategy and one running writer per journal. Prefer a trusted local disk. Set strategy_id and keep the default paper mode for testing.

```python
import json
from pathlib import Path
from quantbot_agent import Agent, capability

config = json.loads(Path("quantbot.json").read_text())
caps = [capability("scan", "scan_count", "metric", "Scanned", unit="count", history=True)]
client = Agent(config, caps, "observer.qb-journal", mode="paper")
client.start()
try:
    import time
    for count in (10, 12, 11):
        if not client.metric("scan", str(count)):
            print("Observation queue full")
        time.sleep(1)
finally:
    client.close()
```

Install explicit handlers by capability ID before start. A handler runs on a background command thread. Synchronize access to local strategy state and recheck the execution deadline, ownership and risk limits immediately before any side effect. Return a status of succeeded, failed or unknown with optional message and data. The permit stays inside the SDK. See [command protections](CONTROL_SECURITY.md).

- Network calls run in background threads. State, metric, standard report and snapshot calls coalesce by key with at most 256 pending keys by default. A false return means the update was not queued. Patches require an idle collection. Retain an unsent delta or replace it with a complete snapshot. Watch resync_required and last_error.
- event() synchronously commits to the local journal before returning. Allow for local disk latency. Handle BufferError at the default 4,096-record cap by retaining the event in your own ledger. Rejected rows remain for inspection. A transient outage uses backoff and unchanged IDs. Acknowledged rows leave the queue. Closing stops workers, so refresh ordinary observations after restart.
- Unfinished commands from another boot and permanently rejected receipts require manual reconciliation. Inspect unresolved(), local execution evidence, the QuantBot audit trail and the external book before taking action. Do not replay an uncertain operation. Journal files and backups may hold private data. Never share them with an AI tool or commit them.

### LumiBot observer

[IterationObserver](../examples/v3/lumibot_monitor.py) accepts measurements from an independently managed strategy. Construct it once in initialize with the paper configuration and a private journal. Capture `started = time.monotonic()` at the start of on_trading_iteration. After the local scan call `observer.observe(started, scanned_count, market_age_ms)`. Call observer.close() when shutting down. This observer registers its own complete metric registry. Merge its declarations into your existing publisher if you already have one. It has no command callbacks or broker API calls. Test with the paper replay before integrating a live data source.
