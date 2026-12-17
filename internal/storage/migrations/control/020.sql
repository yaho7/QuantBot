-- Versioned declared events have a different identity and correction model
-- from the original four fixed report kinds. Never mirror these into metrics.
CREATE TABLE IF NOT EXISTS trading_events (
    seq INTEGER PRIMARY KEY,
    strategy_id TEXT NOT NULL REFERENCES strategies(id),
    capability_id TEXT NOT NULL,
    semantic TEXT NOT NULL,
    record_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    instance_id TEXT NOT NULL,
    boot_id TEXT NOT NULL,
    occurred_at INTEGER NOT NULL,
    observed_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    value TEXT NOT NULL CHECK(json_valid(value)),
    links TEXT NOT NULL CHECK(json_valid(links)),
    account_id TEXT GENERATED ALWAYS AS (json_extract(links,'$.account_id')) VIRTUAL,
    fill_id TEXT GENERATED ALWAYS AS (json_extract(value,'$.fill_id')) VIRTUAL,
    version INTEGER GENERATED ALWAYS AS (json_extract(value,'$.version')) VIRTUAL,
    UNIQUE(strategy_id, capability_id, record_id)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS trading_fill_identity ON trading_events(strategy_id,account_id,fill_id,version) WHERE semantic='fill';
CREATE INDEX IF NOT EXISTS trading_feed ON trading_events(occurred_at DESC,seq DESC);
CREATE INDEX IF NOT EXISTS trading_strategy ON trading_events(strategy_id,occurred_at DESC,seq DESC);
CREATE INDEX IF NOT EXISTS trading_account ON trading_events(account_id,occurred_at DESC,seq DESC);
CREATE INDEX IF NOT EXISTS trading_history ON trading_events(strategy_id,capability_id,observed_at DESC,record_id DESC,revision DESC);
CREATE INDEX IF NOT EXISTS trading_trace ON trading_events(strategy_id,json_extract(links,'$.trace_id'),occurred_at DESC);
CREATE INDEX IF NOT EXISTS trading_order ON trading_events(strategy_id,json_extract(links,'$.order_id'),occurred_at DESC);
