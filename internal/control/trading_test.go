package control

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestTradingEvidence(t *testing.T) {
	c := Capability{ID: "arbitrary", Title: "Test", Kind: "event", ValueType: "object", Trading: &Trading{Version: 1, Semantic: "fill"}}
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	valid := `{"account_id":"team:demo","order_id":"o","instrument_id":"i","fill_id":"f","quantity_type":"incremental","side":"buy","version":1,"fill_quantity":"0.001","fill_price":"1.2","occurred_at":100,"source":"feed"}`
	if err := c.ValidateValue(json.RawMessage(valid), true); err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{{"fill_price", "limit_price"}, {"0.001", "0.0"}, {"team:demo", "12345"}, {"1.2", "1e9"}, {`"source"`, `"fees":"0","source"`}} {
		if c.ValidateValue(json.RawMessage(strings.Replace(valid, pair[0], pair[1], 1)), true) == nil {
			t.Fatal(pair)
		}
	}
	c.Trading.Version = 2
	if c.Validate() == nil {
		t.Fatal("unknown version")
	}
	c.Trading = nil
	if c.Validate() == nil {
		t.Fatal("custom event still requires schema")
	}
}
func TestFixedCloseScope(t *testing.T) {
	manual := false
	c := Capability{Kind: "action", ID: "exit", Title: "Exit", ValueType: "null", Writable: true, Confirm: true, Risk: "high", Trading: &Trading{Version: 1, Semantic: "close_position", AccountID: "team:one", Environment: "paper", Scope: "p-1", Manual: &manual}}
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	c.Confirm = false
	if c.Validate() == nil {
		t.Fatal("unsafe close")
	}
}
