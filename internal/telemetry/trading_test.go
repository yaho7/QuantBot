package telemetry

import (
	"encoding/json"
	"testing"
)

func TestSharedAccounts(t *testing.T) {
	makeRow := func(id, env, currency string, primary, stale bool) tradingRow {
		v, err := json.Marshal(balance{AccountID: id, Currency: currency, Broker: "feed", Primary: primary, Equity: "0.100000000000000001"})
		if err != nil {
			t.Fatal(err)
		}
		return tradingRow{Associations: Associations{AccountID: id}, Environment: env, Stale: stale, Value: v}
	}
	p, err := accountProjection([]tradingRow{
		makeRow("a", "paper", "USD", true, false), makeRow("a", "paper", "USD", false, false),
		makeRow("b", "paper", "USD", true, false), makeRow("a", "live", "USD", true, false), makeRow("c", "paper", "EUR", true, false),
		makeRow("d", "paper", "USD", true, true), makeRow("e", "paper", "EUR", true, false), makeRow("e", "paper", "USD", false, false),
		makeRow("f", "live", "USD", true, false), makeRow("f", "live", "USD", true, false), makeRow("g", "paper", "USD", false, false)})
	if err != nil || p.Excluded != 4 || len(p.Totals) != 3 || p.Totals[2].Daily != "" || p.Totals[2].Equity != "0.200000000000000002" || p.Totals[2].Count != 2 {
		t.Fatal(err, p)
	}
}
