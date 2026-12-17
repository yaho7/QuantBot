package telemetry

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/yaho7/QuantBot/internal/control"
	"github.com/yaho7/QuantBot/internal/notification"
	"github.com/yaho7/QuantBot/internal/realtime"
	"github.com/yaho7/QuantBot/internal/storage"
	"github.com/yaho7/QuantBot/internal/storage/controldb"
	"github.com/yaho7/QuantBot/internal/strategy"
	"net/http"
	"strings"
)

// Copy only explicit IDs. Never infer ownership or join on a title or symbol.
func (a *Associations) bind(raw json.RawMessage) error {
	var fields Associations
	if err := json.Unmarshal(raw, &fields); err != nil {
		return err
	}
	for dest, value := range map[*string]string{
		&a.AccountID: fields.AccountID, &a.Symbol: fields.Symbol, &a.InstrumentID: fields.InstrumentID, &a.OrderID: fields.OrderID,
		&a.PositionID: fields.PositionID, &a.FillID: fields.FillID, &a.ParentOrderID: fields.ParentOrderID,
		&a.SignalID: fields.SignalID, &a.DecisionID: fields.DecisionID, &a.TradeID: fields.TradeID,
	} {
		if value == "" {
			continue
		}
		if *dest != "" && *dest != value {
			return errors.New("association conflicts with reported identity")
		}
		*dest = value
	}
	return nil
}

func (s *Service) saveEvidence(r *http.Request, agent strategy.Agent, writes []declaredWrite, caps map[string]control.Capability) (Ack, error) {
	ctx := r.Context()
	var ack Ack
	var alert bool
	err := storage.WithTx(ctx, s.stores.Control.Write, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		current, err := strategy.Authorize(ctx, q, r.Header.Get("Authorization"), strategy.ReportScope)
		if err != nil {
			return err
		}
		registry, err := q.GetControlRegistry(ctx, agent.StrategyID)
		if err != nil {
			return err
		}
		if current.BootID != registry.BootID || current.InstanceID != registry.InstanceID || registry.Revision != writes[0].revision {
			return control.ErrRegistryChanged
		}
		for _, w := range writes {
			rec := w.record
			semantic := caps[rec.CapabilityID].Trading.Semantic
			links, err := json.Marshal(rec.Associations)
			if err != nil {
				return err
			}
			var data struct {
				Occurred int64 `json:"occurred_at"`
				Version  int
			}
			if err := json.Unmarshal(rec.Value, &data); err != nil {
				return err
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO trading_events(strategy_id,capability_id,semantic,record_id,revision,instance_id,boot_id,occurred_at,observed_at,received_at,value,links)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`, agent.StrategyID, rec.CapabilityID, semantic, rec.ID, w.revision, agent.InstanceID, agent.BootID, data.Occurred, rec.ObservedAt, w.receivedAt, string(rec.Value), string(links))
			if err != nil {
				return err
			}
			n, err := res.RowsAffected()
			if err != nil {
				return err
			}
			if n == 1 {
				alert = alert || semantic == "incident" || semantic == "order_event"
				if err := monitorTrading(ctx, tx, agent, semantic, rec.Value, string(links), data.Occurred, w.receivedAt); err != nil {
					return err
				}
				ack.Inserted++
				continue
			}
			var matches bool
			err = tx.QueryRowContext(ctx, `SELECT semantic=? AND value=? AND links=? AND observed_at=? FROM trading_events
 WHERE strategy_id=? AND capability_id=? AND record_id=?`, semantic, string(rec.Value), string(links), rec.ObservedAt, agent.StrategyID, rec.CapabilityID, rec.ID).Scan(&matches)
			if errors.Is(err, sql.ErrNoRows) && semantic == "fill" {
				err = tx.QueryRowContext(ctx, `SELECT value=? AND links=? FROM trading_events WHERE semantic='fill' AND strategy_id=? AND account_id=? AND fill_id=? AND version=?`, string(rec.Value), string(links), agent.StrategyID, rec.Associations.AccountID, rec.Associations.FillID, data.Version).Scan(&matches)
			}
			if err != nil {
				return err
			}
			if matches {
				ack.Duplicate++
			} else {
				ack.add(w.index, conflict)
			}
		}
		return nil
	})
	if err == nil && ack.Inserted > 0 {
		s.notify.Emit(agent.StrategyID, realtime.Telemetry)
		s.notify.Emit(agent.StrategyID, realtime.Trading)
		if alert {
			s.notify.Emit(agent.StrategyID, realtime.Alerts)
		}
	}
	return ack, err
}

func evidenceRecords(ctx context.Context, db *sql.DB, where string, args ...any) ([]declaredView, error) {
	rows, err := db.QueryContext(ctx, `SELECT record_id,capability_id,observed_at,occurred_at,value,links,revision,received_at,instance_id,boot_id FROM trading_events WHERE `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []declaredView
	for rows.Next() {
		var v declaredView
		var value, links string
		if err := rows.Scan(&v.ID, &v.CapabilityID, &v.ObservedAt, &v.OccurredAt, &value, &links, &v.Revision, &v.ReceivedAt, &v.InstanceID, &v.BootID); err != nil {
			return nil, err
		}
		v.Value = json.RawMessage(value)
		if err := json.Unmarshal([]byte(links), &v.Associations); err != nil {
			return nil, err
		}
		result = append(result, v)
	}
	return result, rows.Err()
}

func monitorTrading(ctx context.Context, tx *sql.Tx, agent strategy.Agent, semantic string, value json.RawMessage, links string, at, now int64) error {
	if semantic != "order_event" && semantic != "incident" && semantic != "reconciliation" {
		return nil
	}
	var v struct{ Status, Code, Severity string }
	if err := json.Unmarshal(value, &v); err != nil {
		return err
	}
	var ids Associations
	if err := json.Unmarshal([]byte(links), &ids); err != nil {
		return err
	}
	o := notification.Observation{Strategy: agent.StrategyID, Instance: agent.InstanceID, At: at, Links: links, Code: v.Code, Severity: v.Severity, Open: v.Status == "open"}
	switch semantic {
	case "order_event":
		if v.Status != "unknown" && v.Status != "rejected" {
			return nil
		}
		o.Code = "order_" + v.Status
		o.Severity = "warning"
		o.Open = true
	case "reconciliation":
		if v.Status != "mismatch" && v.Status != "consistent" {
			return nil
		}
		o.Code = "position_mismatch"
		o.Open = v.Status == "mismatch"
		o.Severity = "critical"
	}
	o.Key = strings.Join([]string{semantic, o.Code, ids.AccountID, ids.InstrumentID, ids.PositionID, ids.OrderID}, "|")
	_, err := notification.Observe(ctx, tx, o, now)
	return err
}
