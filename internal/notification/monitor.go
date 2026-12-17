package notification

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/yaho7/QuantBot/internal/auth"
	"github.com/yaho7/QuantBot/internal/realtime"
	"github.com/yaho7/QuantBot/internal/storage"
	"github.com/yaho7/QuantBot/internal/strategy"
	"log/slog"
	"time"
)

type Observation struct {
	Strategy, Instance, Key, Code, Severity, Links string
	Open                                           bool
	At                                             int64
}

// Record the compact state change and reuse the existing durable alert
// feed and outbox. Never put free-form Agent messages in outbound templates.
func Observe(ctx context.Context, tx *sql.Tx, o Observation, now int64) (bool, error) {
	var last string
	var at, sent int64
	err := tx.QueryRowContext(ctx, `SELECT state,observed_at,notified_at FROM monitor_conditions WHERE strategy_id=? AND condition_id=?`, o.Strategy, o.Key).Scan(&last, &at, &sent)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	state := "resolved"
	if o.Open {
		state = o.Severity
	}
	if at > o.At || at == o.At && last == state {
		return false, nil
	}
	notify := last != state && (o.Open || last != "") || o.Open && now-sent >= 300000
	if notify {
		sent = now
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO monitor_conditions VALUES(?,?,?,?,?)
 ON CONFLICT(strategy_id,condition_id) DO UPDATE SET state=excluded.state,observed_at=excluded.observed_at,notified_at=excluded.notified_at`, o.Strategy, o.Key, state, o.At, sent)
	if err != nil || !notify {
		return false, err
	}
	severity := o.Severity
	if !o.Open {
		severity = "info"
	}
	data, err := json.Marshal(map[string]string{"code": o.Code, "severity": severity, "message": o.Code + " · " + state})
	if err != nil {
		return false, err
	}
	id := "monitor-" + auth.Digest(o.Key+":"+state+":"+time.UnixMilli(o.At).UTC().String())
	_, err = tx.ExecContext(ctx, `INSERT INTO trade_events(strategy_id,report_id,instance_id,kind,series,observed_at,data,fingerprint,associations,received_at)
 VALUES(?,?,?,'alert',?,?,?,?,?,?) ON CONFLICT DO NOTHING`, o.Strategy, id, o.Instance, o.Code, o.At, string(data), id, o.Links, now)
	return err == nil, err
}

func (s *Service) MonitorPresence(ctx context.Context, notify realtime.Notify) {
	tick := time.NewTicker(10 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			if err := s.presence(ctx, notify, now); err != nil && ctx.Err() == nil {
				slog.Error("presence monitoring", "error", err)
			}
		}
	}
}

func (s *Service) presence(ctx context.Context, notify realtime.Notify, now time.Time) error {
	// Only the current publisher represents a strategy. Retired workers do not
	// become perpetual offline alerts.
	cutoff := now.Add(-strategy.PresenceTTL).Unix()
	rows, err := s.store.Read.QueryContext(ctx, `SELECT r.strategy_id,r.instance_id,i.last_seen<=?
 FROM control_registries r JOIN strategies s ON s.id=r.strategy_id
 JOIN agent_instances i ON i.strategy_id=r.strategy_id AND i.instance_id=r.instance_id
 LEFT JOIN monitor_conditions m ON m.strategy_id=r.strategy_id AND m.condition_id='publisher'
 WHERE s.archived_at IS NULL AND (i.last_seen<=?)<>(coalesce(m.state,'resolved')<>'resolved') LIMIT 100`, cutoff, cutoff)
	if err != nil {
		return err
	}
	defer rows.Close()
	var changes []Observation
	for rows.Next() {
		o := Observation{Key: "publisher", Code: "agent_offline", Severity: "warning", At: now.UnixMilli(), Links: "{}"}
		if err := rows.Scan(&o.Strategy, &o.Instance, &o.Open); err != nil {
			return err
		}
		changes = append(changes, o)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, o := range changes {
		if err := storage.WithTx(ctx, s.store.Write, func(tx *sql.Tx) error {
			_, err := Observe(ctx, tx, o, o.At)
			return err
		}); err != nil {
			return err
		}
		notify.Emit(o.Strategy, realtime.Alerts)
	}
	return nil
}
