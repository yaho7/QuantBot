package telemetry

import (
	"encoding/json"
	"testing"
)

func TestExecutionQuality(t *testing.T) {
	fill := func(side, p, ref, typ string) tradingRow {
		v, err := json.Marshal(map[string]any{"signal_at": 10, "submitted_at": 21, "acknowledged_at": 20, "occurred_at": 56, "side": side, "fill_price": p, "reference_price": "100", "reference_type": ref, "quantity_type": typ, "fill_quantity": "0.25", "multiplier": "1", "currency": "USD"})
		if err != nil {
			t.Fatal(err)
		}
		return tradingRow{Value: v, Semantic: "fill"}
	}
	rows := []tradingRow{fill("buy", "101", "signal", "incremental"), fill("sell", "98", "signal", "incremental"), fill("buy", "99", "signal", "incremental"), fill("buy", "100", "signal", "cumulative"), fill("sell", "110", "bid", "incremental")}
	groups, err := executionQuality(rows)
	if err != nil || len(groups) != 2 {
		t.Fatal(err, groups)
	}
	stats := groups[0].Measures["bps"]
	if stats.Count != 3 || stats.Median != "100" || stats.P95 != "200" || stats.Mean != "66.66666667" || rows[2].Quality["improvement"] != "0.25" || rows[1].Quality["adverse_cost"] != "0.5" || rows[0].Quality["fill_ms"] != "35" || rows[0].Quality["acknowledgement_ms"] != "" || rows[3].Quality["bps"] != "" {
		t.Fatal(rows, stats)
	}
}
