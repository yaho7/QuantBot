package server

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func tradingAgent(t *testing.T, call protocolCall, mode string) (string, string) {
	t.Helper()
	var created struct {
		Strategy   struct{ ID string }
		Credential struct{ Token string }
	}
	decodeTest(t, call("POST", "/admin/strategies", `{"name":"Independent agent","mode":"`+mode+`"}`, "", 201), &created)
	var worker struct{ Session, Mode string }
	decodeTest(t, call("POST", "/agent/session", `{"bootId":"boot"}`, created.Credential.Token, 201), &worker)
	if worker.Mode != mode {
		t.Fatal(worker.Mode)
	}
	return created.Strategy.ID, worker.Session
}

const tradingRegistry = `{"revision":0,"capabilities":[
 {"id":"inventory","title":"Balances","kind":"resource","value_type":"object","trading":{"version":1,"semantic":"account_snapshot","environment":"paper"}},
 {"id":"ledger","title":"Trades","kind":"event","value_type":"object","history":true,"trading":{"version":1,"semantic":"fill"}}
]}`

func TestDurableExecutionEvidence(t *testing.T) {
	key := "first"
	stores, call := protocolFixture(t, &key)
	id, token := tradingAgent(t, call, "paper")
	call("PUT", "/agent/capabilities", strings.Replace(tradingRegistry, "paper", "live", 1), token, 400)
	call("PUT", "/agent/capabilities", tradingRegistry, token, 200)
	now := time.Now().UnixMilli()
	snapshot := fmt.Sprintf(`{"revision":1,"resourceRevision":0,"mode":"snapshot","observedAt":%d,"items":[{"id":"desk:one","value":{"account_id":"desk:one","broker":"paper","environment":"paper","display_name":"Test","currency":"USD","source":"feed","primary":true,"equity":"123.000000000000000001"}}]}`, now)
	call("PUT", "/agent/resources/inventory", snapshot, token, 200)
	if !strings.Contains(call("PUT", "/agent/capabilities", tradingRegistry, token, 200).Body.String(), `"inventory":1`) {
		t.Fatal("missing checkpoint")
	}
	key = "sync"
	staleSync := strings.Replace(strings.Replace(snapshot, `"resourceRevision":0`, `"resourceRevision":1`, 1), `"equity":`, `"synced_at":1,"equity":`, 1)
	call("PUT", "/agent/resources/inventory", staleSync, token, 200)
	if !strings.Contains(call("GET", "/trading/accounts", "", "", 200).Body.String(), `"status":"stale"`) {
		t.Fatal("old sync reported fresh")
	}
	key = "stale"
	call("PUT", "/agent/resources/inventory", strings.Replace(strings.Replace(snapshot, `"resourceRevision":0`, `"resourceRevision":2`, 1), `"value":`, fmt.Sprintf(`"observedAt":%d,"value":`, now-1), 1), token, 409)
	fill := fmt.Sprintf(`{"revision":1,"records":[{"id":"event1","capabilityId":"ledger","observedAt":%d,"associations":{"trace_id":"trace","command_id":"_abcdefghijklmnopqrstuvwxyz12345"},"value":{"account_id":"desk:one","order_id":"o","instrument_id":"i","fill_id":"f","quantity_type":"incremental","side":"buy","version":1,"fill_quantity":"0.001","fill_price":"1.2","occurred_at":%d,"source":"feed"}}]}`, now, now)
	call("POST", "/agent/events", fill, token, 200)
	retry := strings.Replace(fill, "event1", "event2", 1)
	if !strings.Contains(call("POST", "/agent/events", retry, token, 200).Body.String(), `"duplicate":1`) {
		t.Fatal("duplicate execution")
	}
	call("POST", "/agent/events", strings.Replace(retry, "0.001", "5", 1), token, 422)
	call("POST", "/agent/events", strings.Replace(retry, `"version":1`, `"version":2,"fees":"0.02","fee_currency":"USD","fee_status":"known"`, 1), token, 200)
	for _, path := range []string{"/capabilities/ledger/history", "/related?field=trace_id&value=trace", "/related?field=command_id&value=_abcdefghijklmnopqrstuvwxyz12345", "/capability-data"} {
		if !strings.Contains(call("GET", "/strategies/"+id+path, "", "", 200).Body.String(), "fee_currency") {
			t.Fatal(path)
		}
	}
	for _, path := range []string{"/trading/accounts", "/trading/feed?view=resources"} {
		if !strings.Contains(call("GET", path, "", "", 200).Body.String(), "123.000000000000000001") {
			t.Fatal(path)
		}
	}
	rows := call("GET", "/trading/feed?view=fills&account=desk:one&order=o", "", "", 200).Body.String()
	if !strings.Contains(rows, "event2") || strings.Contains(rows, "event1") {
		t.Fatal(rows)
	}
	if strings.Contains(call("GET", "/trading/feed?environment=live", "", "", 200).Body.String(), "event2") {
		t.Fatal("cross environment")
	}
	call("GET", "/trading/feed?limit=500", "", "", 400)
	var n int
	if err := stores.Metrics.Read.QueryRow("SELECT COUNT(*) FROM capability_samples WHERE capability_id='ledger'").Scan(&n); err != nil || n != 0 {
		t.Fatal(err, n)
	}
}

func TestCommonEquityCurve(t *testing.T) {
	key := "curve"
	_, call := protocolFixture(t, &key)
	now := time.Now().UnixMilli()
	for i, account := range []string{"desk:one", "desk:two", "desk:one"} {
		_, token := tradingAgent(t, call, "paper")
		call("PUT", "/agent/capabilities", tradingRegistry, token, 200)
		call("PUT", "/agent/resources/inventory", fmt.Sprintf(`{"revision":1,"resourceRevision":0,"mode":"snapshot","observedAt":%d,"items":[{"id":"%s","value":{"account_id":"%s","broker":"paper","environment":"paper","display_name":"Test","currency":"USD","source":"feed","primary":%t,"equity":"1"}}]}`, now, account, account, i < 2), token, 200)
		for j, v := range []string{"10.01", "9", "8.008"} {
			if i == 1 && j == 1 {
				continue
			}
			if i == 2 {
				v = "1000"
			}
			call("POST", "/agent/reports", fmt.Sprintf(`{"records":[{"id":"e%d","kind":"equity","observedAt":%d,"data":{"accountId":"%s","currency":"USD","value":"%s"}}]}`, j, now-int64(3-j)*60000, account, v), token, 200)
		}
	}
	path := "/trading/curve?environment=paper&currency=USD"
	var curve struct {
		Cohort   string
		Accounts int
		Points   []struct{ Equity, Change, DrawdownPct string }
	}
	decodeTest(t, call("GET", path+"&hours=1", "", "", 200), &curve)
	if curve.Accounts != 2 || curve.Cohort == "" || len(curve.Points) != 2 || curve.Points[0].Equity != "20.02" || curve.Points[1].Change != "-4.004" || curve.Points[1].DrawdownPct != "20" {
		t.Fatalf("%+v", curve)
	}
	call("GET", path+"&hours=3", "", "", 400)
	call("GET", strings.Replace(path, "paper", "live", 1), "", "", 404)
}

func TestMonitorSummary(t *testing.T) {
	key := "monitor"
	_, call := protocolFixture(t, &key)
	id, token := tradingAgent(t, call, "paper")
	now := time.Now().UnixMilli()
	call("POST", "/agent/reports", fmt.Sprintf(`{"records":[
 {"id":"strategy","kind":"status","observedAt":%d,"data":{"state":"error","message":"Private details"}},
 {"id":"log","kind":"log","observedAt":%d,"data":{"severity":"info","message":"Ready"}},
 {"id":"equity","kind":"equity","observedAt":%d,"data":{"accountId":"desk","currency":"USD","value":"1234"}}
 ]}`, now, now, now), token, 200)
	var summary map[string]struct{ Equity, Error bool }
	decodeTest(t, call("GET", "/monitor/status", "", "", 200), &summary)
	if !summary[id].Error || !summary[id].Equity {
		t.Fatal(summary)
	}
	body := call("GET", "/monitor/activity", "", "", 200).Body.String()
	if !strings.Contains(body, "Ready") || strings.Contains(body, "Private details") {
		t.Fatal(body)
	}
}
