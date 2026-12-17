CREATE TABLE IF NOT EXISTS monitor_conditions(
    strategy_id TEXT NOT NULL REFERENCES strategies(id),
    condition_id TEXT NOT NULL,
    state TEXT NOT NULL,
    observed_at INTEGER NOT NULL,
    notified_at INTEGER NOT NULL,
    PRIMARY KEY(strategy_id,condition_id)
) STRICT, WITHOUT ROWID;

-- One notification for the first incremental execution, never a fee revision.
CREATE TRIGGER IF NOT EXISTS notify_trading_fill AFTER INSERT ON trading_events
WHEN NEW.semantic='fill' AND json_extract(NEW.value,'$.quantity_type')='incremental'
AND NOT EXISTS (SELECT 1 FROM trading_events e WHERE e.semantic='fill'
 AND e.strategy_id=NEW.strategy_id AND e.account_id=NEW.account_id AND e.fill_id=NEW.fill_id AND e.seq<>NEW.seq)
AND EXISTS (SELECT 1 FROM notification_channels c,json_each(c.events) j WHERE c.enabled=1 AND j.value='fill')
BEGIN
    INSERT INTO notification_events(kind,title,body,created_at)
    SELECT 'fill','QuantBot · '||mode||' · '||name,
      'Execution reported · '||json_extract(NEW.value,'$.side')||' · '||json_extract(NEW.value,'$.instrument_id'),NEW.received_at
    FROM strategies WHERE id=NEW.strategy_id;
    INSERT INTO notification_deliveries(channel_id,event_id,status,next_at)
    SELECT c.id,last_insert_rowid(),'queued',NEW.received_at
    FROM notification_channels c,json_each(c.events) j WHERE c.enabled=1 AND j.value='fill';
END;

CREATE TRIGGER IF NOT EXISTS notify_expired_command AFTER INSERT ON command_transitions
WHEN NEW.next='expired' AND EXISTS (
 SELECT 1 FROM notification_channels c,json_each(c.events) j WHERE c.enabled=1 AND j.value='command')
BEGIN
    INSERT INTO notification_events(kind,title,body,created_at)
    SELECT 'command','QuantBot · '||s.mode||' · '||s.name,'Control expired · '||cmd.control_id,NEW.at
    FROM commands cmd JOIN strategies s ON s.id=cmd.strategy_id WHERE cmd.id=NEW.command_id;
    INSERT INTO notification_deliveries(channel_id,event_id,status,next_at)
    SELECT c.id,last_insert_rowid(),'queued',NEW.at
    FROM notification_channels c,json_each(c.events) j WHERE c.enabled=1 AND j.value='command';
END;
