package telemetry

import (
	"cmp"
	"context"
	"encoding/json"
	"math"
	"net/http"
	"slices"
	"time"

	"github.com/yaho7/QuantBot/internal/httpapi"
	"github.com/yaho7/QuantBot/internal/storage/controldb"
)

// One row per strategy instead of loading every instance's full telemetry
// and open orders just to choose a chart or flag a reported error.
func (s *Service) fleet(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	rows, err := s.stores.Metrics.Read.QueryContext(ctx, `SELECT strategy_id, max(kind='equity'),
 max(CASE WHEN kind='status' AND json_extract(data,'$.state')='error' THEN 1 ELSE 0 END)
 FROM latest_samples WHERE kind IN ('status','equity') GROUP BY strategy_id`)
	if err != nil {
		writeError(w, err)
		return
	}
	defer rows.Close()
	type status struct {
		Equity bool `json:"equity"`
		Error  bool `json:"error"`
	}
	result := map[string]status{}
	for rows.Next() {
		var key string
		var value status
		if err := rows.Scan(&key, &value.Equity, &value.Error); err != nil {
			writeError(w, err)
			return
		}
		result[key] = value
	}
	if err := rows.Err(); err != nil {
		writeError(w, err)
		return
	}
	httpapi.JSON(w, 200, result)
}

// This is a recent activity window. Detailed histories keep their native cursors.
func (s *Service) activity(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	const n = 50
	items := make([]readRecord, 0, n*3)
	control := controldb.New(s.stores.Control.Read)
	for _, kind := range []string{"risk", "alert"} {
		records, err := control.ListTradeEvents(ctx, controldb.ListTradeEventsParams{Kind: kind, BeforeAt: math.MaxInt64, PageSize: n})
		if err != nil {
			writeError(w, err)
			return
		}
		for _, record := range records {
			items = append(items, tradeRecord(record))
		}
	}
	rows, err := s.stores.Metrics.Read.QueryContext(ctx, `SELECT strategy_id,instance_id,report_id,kind,observed_at,data,associations FROM samples
 WHERE kind IN ('log','signal') ORDER BY observed_at DESC,strategy_id,report_id,kind LIMIT ?`, n)
	if err != nil {
		writeError(w, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var row readRecord
		var data, links string
		if err := rows.Scan(&row.StrategyID, &row.InstanceID, &row.ID, &row.Kind, &row.ObservedAt, &data, &links); err != nil {
			writeError(w, err)
			return
		}
		row.Data = json.RawMessage(data)
		if err := json.Unmarshal([]byte(links), &row.Associations); err != nil {
			writeError(w, err)
			return
		}
		items = append(items, row)
	}
	if err := rows.Err(); err != nil {
		writeError(w, err)
		return
	}
	slices.SortStableFunc(items, func(a, b readRecord) int { return cmp.Compare(b.ObservedAt, a.ObservedAt) })
	httpapi.JSON(w, 200, items[:min(n, len(items))])
}
