package server

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/yaho7/QuantBot/internal/command"
	"github.com/yaho7/QuantBot/internal/config"
	"github.com/yaho7/QuantBot/internal/storage"
	"github.com/yaho7/QuantBot/internal/telemetry"
)

type protocolCall func(string, string, string, string, int) *httptest.ResponseRecorder

func protocolFixture(t *testing.T, rscKey *string) (*storage.Stores, protocolCall) {
	stores, err := storage.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = stores.Close() })
	handler := testRoutes(t, stores, config.Config{}, command.New(stores.Control, t.Context(), 0, nil))
	const origin = "http://127.0.0.1:23456"
	account, cookie := parseSession(t, requestAuth(t, handler, "POST", "/setup", `{"username":"admin","password":"paper-test-password"}`, origin, nil, "", 200))

	call := func(method, path, body, token string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, origin+apiPath(path), strings.NewReader(body))
		req.RemoteAddr = "127.0.0.1:12345"
		req.Header.Set("Content-Type", "application/json")
		if strings.HasPrefix(path, "/agent/") {
			req.Header.Set("Authorization", "Bearer "+token)
			if strings.HasSuffix(path, "/claim") {
				req.Header.Set("Idempotency-Key", "test-claim")
			} else if strings.Contains(path, "/resources/") {
				req.Header.Set("Idempotency-Key", *rscKey)
			}
		} else {
			req.Header.Set("Origin", origin)
			req.Header.Set("X-CSRF-Token", account.CSRF)
			req.Header.Set("Idempotency-Key", "key-"+fmt.Sprint(time.Now().UnixNano()))
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s: got %d want %d: %s", method, path, rec.Code, status, rec.Body)
		}
		return rec
	}
	return stores, call
}
func TestDeclaredDataReplayAndRevisionFencing(t *testing.T) {
	rscKey := "snapshot-1"
	stores, call := protocolFixture(t, &rscKey)
	var created struct {
		Strategy   struct{ ID string }
		Credential struct{ Token string }
	}
	decodeTest(t, call("POST", "/admin/strategies", `{"name":"Declared data","mode":"paper"}`, "", 201), &created)
	var worker struct {
		Session  string
		Revision int64
	}
	decodeTest(t, call("POST", "/agent/session", `{"instanceId":"reporter","bootId":"run"}`, created.Credential.Token, 201), &worker)
	path := "/strategies/" + created.Strategy.ID
	registry := `{"revision":0,"capabilities":[
	  {"id":"latency","kind":"metric","title":"Latency","value_type":"decimal","history":true,"unit":"ms","presentation":{"suggested":true,"surface":["strategy"]}},
	  {"id":"broker","kind":"state","title":"Broker","value_type":"boolean","history":true,"group":"health","stale_after_seconds":2,"alert_suggestion":{"type":"stale"}},
	  {"id":"position","kind":"resource","title":"Positions","value_type":"object","history":true,"value_schema":{"type":"object","properties":{"symbol":{"type":"string"}},"required":["symbol"]}},
	  {"id":"signal","kind":"event","title":"Signal","value_type":"object","history":false,"value_schema":{"type":"object","properties":{"symbol":{"type":"string"}},"required":["symbol"]}},
	  {"id":"limit","kind":"parameter","title":"Limit","value_type":"decimal","writable":true,"stale_after_seconds":2},
	  {"id":"apply","kind":"action","title":"Apply","value_type":"null","writable":true,"atomic_parameters":["limit"]}
	]}`
	var observer struct{ Session string }
	decodeTest(t, call("POST", "/agent/session", `{"instanceId":"analytics","bootId":"analytics-boot"}`, created.Credential.Token, 201), &observer)

	call("PUT", "/agent/capabilities", registry, worker.Session, 200)
	call("PUT", "/agent/capabilities", registry, worker.Session, 200)
	const observerRegistry = `{"revision":1,"capabilities":[{"id":"broker","kind":"state","title":"Broker","value_type":"boolean","history":true,"group":"health"}]}`
	if conflict := call("PUT", "/agent/capabilities", observerRegistry, observer.Session, 409); !strings.Contains(conflict.Body.String(), `"registry_in_use"`) {
		t.Fatal(conflict.Body)
	}
	now := time.Now().UnixMilli()
	state := fmt.Sprintf(`{"revision":1,"states":[{"id":"broker","value":false,"observedAt":%d},{"id":"limit","value":"2","observedAt":%d},{"id":"apply","value":null,"observedAt":%d}]}`, now-3500, now-3500, now)
	call("PUT", "/agent/state", state, worker.Session, 200)
	if replay := call("PUT", "/agent/state", state, worker.Session, 200); !strings.Contains(replay.Body.String(), `"duplicate":3`) {
		t.Fatal(replay.Body)
	}
	if got := call("GET", path+"/capabilities", "", "", 200); !strings.Contains(got.Body.String(), `"status":"degraded"`) || !strings.Contains(got.Body.String(), `"renderer":"line"`) {
		t.Fatal(got.Body)
	}
	call("POST", path+"/commands", `{"controlId":"limit","revision":1,"input":"3"}`, "", 409)
	call("POST", path+"/commands", `{"controlId":"apply","revision":1,"input":{"limit":"3"}}`, "", 400)
	call("PUT", "/agent/state", strings.Replace(state, `"value":"2"`, `"value":2`, 1), worker.Session, 400)
	stateHistory := call("GET", path+"/capabilities/broker/history?source=state", "", "", 200)
	if !strings.Contains(stateHistory.Body.String(), `"value":false`) || !strings.Contains(stateHistory.Body.String(), `"receivedAt":`) {
		t.Fatal(stateHistory.Body)
	}

	report := fmt.Sprintf(`{"revision":1,"records":[{"id":"metric1","capabilityId":"latency","value":"1.001","observedAt":%d,"associations":{"correlation_id":"trace1"}}]}`, now)
	resource := fmt.Sprintf(`{"revision":1,"resourceRevision":0,"mode":"snapshot","observedAt":%d,"items":[{"id":"position1","value":{"symbol":"BTC"},"associations":{"account_id":"paper","signal_id":"signal1","correlation_id":"trace1"}},{"id":"position2","value":{"symbol":"ETH"}}]}`, now)
	resourcePath := "/agent/resources/position"
	call("PUT", resourcePath, resource, worker.Session, 200)
	if retry := call("PUT", resourcePath, resource, worker.Session, 200); !strings.Contains(retry.Body.String(), `"duplicate":true`) {
		t.Fatal(retry.Body)
	}
	call("PUT", resourcePath, strings.Replace(resource, "ETH", "SOL", 1), worker.Session, 409)
	rscKey = "stale"
	call("PUT", resourcePath, resource, worker.Session, 409)
	rscKey = "patch"
	patch := fmt.Sprintf(`{"revision":1,"resourceRevision":1,"mode":"patch","observedAt":%d,"upsert":[{"id":"position1","value":{"symbol":"BTC"},"associations":{"signal_id":"signal1","correlation_id":"trace1"}}]}`, now)
	call("PUT", resourcePath, patch, worker.Session, 200)
	if read := call("GET", path+"/resources/position", "", "", 200); !strings.Contains(read.Body.String(), `"id":"position2"`) {
		t.Fatal("patch deleted omitted resource")
	}
	rscKey = "bad-patch"
	badPatch := fmt.Sprintf(`{"revision":1,"resourceRevision":2,"mode":"patch","observedAt":%d,"delete":["position2"],"upsert":[{"id":"position1","value":{"symbol":42}}]}`, now)
	call("PUT", resourcePath, badPatch, worker.Session, 422)
	if read := call("GET", path+"/resources/position", "", "", 200); !strings.Contains(read.Body.String(), `"id":"position2"`) {
		t.Fatal("invalid patch deleted a resource")
	}
	rscKey = "delete"
	deleteBody := fmt.Sprintf(`{"revision":1,"resourceRevision":2,"mode":"patch","observedAt":%d,"delete":["position2"]}`, now)
	call("PUT", resourcePath, deleteBody, worker.Session, 200)
	if read := call("GET", path+"/resources/position", "", "", 200); strings.Contains(read.Body.String(), `"id":"position2"`) {
		t.Fatal("explicit delete did not remove resource")
	}
	rscKey = "patch"
	if retry := call("PUT", resourcePath, patch, worker.Session, 200); !strings.Contains(retry.Body.String(), `"duplicate":true`) {
		t.Fatal(retry.Body)
	}
	event := fmt.Sprintf(`{"revision":1,"records":[{"id":"signal1","capabilityId":"signal","value":{"symbol":"BTC"},"observedAt":%d}]}`, now)
	for _, p := range []struct{ method, path, body string }{
		{"POST", "/agent/reports", report}, {"POST", "/agent/events", event},
	} {
		var ack telemetry.Ack
		decodeTest(t, call(p.method, p.path, p.body, worker.Session, 200), &ack)
		if ack.Inserted != 1 {
			t.Fatal(ack)
		}
		decodeTest(t, call(p.method, p.path, p.body, worker.Session, 200), &ack)
		if ack.Duplicate != 1 {
			t.Fatal(ack)
		}
	}
	call("POST", "/agent/reports", strings.Replace(report, `"1.001"`, `1.001`, 1), worker.Session, 422)
	call("POST", "/agent/events", strings.Replace(event, `"BTC"`, `"ETH"`, 1), worker.Session, 422)
	if history := call("GET", path+"/capabilities/signal/history", "", "", 200); strings.TrimSpace(history.Body.String()) != "[]" {
		t.Fatal(history.Body)
	}
	if history := call("GET", path+"/resources/position/history", "", "", 200); !strings.Contains(history.Body.String(), `"signal_id":"signal1"`) ||
		!strings.Contains(history.Body.String(), `"revision":1`) {
		t.Fatal(history.Body)
	}
	fill := fmt.Sprintf(`{"records":[{"id":"paper-fill","kind":"fill","observedAt":%d,"associations":{"correlation_id":"trace1"},"data":{"accountId":"paper","fillId":"fill1","orderId":"order1","symbol":"BTC","side":"buy","quantity":"1","price":"10"}}]}`, now)
	call("POST", "/agent/events", fill, worker.Session, 200)
	matches := call("GET", path+"/related?field=correlation_id&value=trace1", "", "", 200)
	for _, id := range []string{"paper-fill", "metric1", "position1"} {
		if !strings.Contains(matches.Body.String(), `"id":"`+id+`"`) {
			t.Fatalf("related record %q missing: %s", id, matches.Body)
		}
	}
	if strings.Contains(matches.Body.String(), `"id":"signal1"`) {
		t.Fatalf("included an event without an explicit match: %s", matches.Body)
	}
	call("GET", path+"/related?field=data.orderId&value=trace1", "", "", 400)
	fresh := time.Now().UnixMilli()
	call("PUT", "/agent/state", fmt.Sprintf(`{"revision":1,"states":[{"id":"limit","value":"2","observedAt":%d}]}`, fresh), worker.Session, 200)
	call("POST", path+"/commands", `{"controlId":"apply","revision":1,"input":{"limit":"3","extra":true}}`, "", 400)
	var plan struct{ ID, Status string }
	decodeTest(t, call("POST", path+"/commands", `{"controlId":"apply","revision":1,"input":{"limit":"3"}}`, "", 201), &plan)
	if plan.Status != "confirmation_required" {
		t.Fatal(plan)
	}
	commandPath := "/commands/" + plan.ID
	call("POST", "/agent"+commandPath+"/claim", "", worker.Session, 409)
	call("POST", commandPath+"/confirm", "", "", 200)
	call("POST", path+"/commands", `{"controlId":"limit","revision":1,"input":"3"}`, "", 400)
	var grant struct{ Permit, Command string }
	decodeTest(t, call("POST", "/agent"+commandPath+"/claim", "", worker.Session, 200), &grant)
	if grant.Command != "apply" || grant.Permit == "" {
		t.Fatal("atomic action must receive one permit")
	}
	replay := call("POST", "/agent"+commandPath+"/claim", "", worker.Session, 409)
	if !strings.Contains(replay.Body.String(), "claim_reconciliation_required") ||
		!strings.Contains(replay.Body.String(), `"status":"unknown"`) || strings.Contains(replay.Body.String(), grant.Permit) {
		t.Fatalf("lost claim response did not enter reconciliation: %s", replay.Body)
	}
	receipt := fmt.Sprintf(`{"permit":%q,"status":"succeeded"}`, grant.Permit)
	call("POST", "/agent"+commandPath+"/result", receipt, worker.Session, 200)
	call("POST", "/agent"+commandPath+"/result", receipt, worker.Session, 200)
	if saved := call("GET", path+"/capabilities", "", "", 200); !strings.Contains(saved.Body.String(), `"value":"2"`) {
		t.Fatal("a command receipt must not replace actual state")
	}
	var next struct {
		Revision     int              `json:"revision"`
		Capabilities []map[string]any `json:"capabilities"`
	}
	if err := json.Unmarshal([]byte(registry), &next); err != nil {
		t.Fatal(err)
	}
	next.Revision = 1
	next.Capabilities[0]["title"] = "Renamed latency"
	next.Capabilities = append(next.Capabilities, map[string]any{"id": "new", "kind": "state", "title": "New", "value_type": "boolean"})
	body, err := json.Marshal(next)
	if err != nil {
		t.Fatal(err)
	}
	call("PUT", "/agent/capabilities", string(body), observer.Session, 409)
	call("PUT", "/agent/capabilities", string(body), worker.Session, 200)
	if got := call("GET", path+"/capabilities", "", "", 200); !strings.Contains(got.Body.String(), `"value":false`) {
		t.Fatalf("unrelated registry edit removed state: %s", got.Body)
	}
	if latest := call("GET", path+"/capability-data", "", "", 200); !strings.Contains(latest.Body.String(), `"value":"1.001"`) {
		t.Fatalf("unrelated registry edit removed latest metric: %s", latest.Body)
	}
	next.Revision = 2
	next.Capabilities[0]["unit"] = "seconds"
	body, err = json.Marshal(next)
	if err != nil {
		t.Fatal(err)
	}
	call("PUT", "/agent/capabilities", string(body), worker.Session, 200)
	if latest := call("GET", path+"/capability-data", "", "", 200); strings.Contains(latest.Body.String(), `"id":"metric1"`) {
		t.Fatalf("incompatible registry edit did not isolate the affected observation: %s", latest.Body)
	}
	if read := call("GET", path+"/resources/position", "", "", 200); !strings.Contains(read.Body.String(), `"id":"position1"`) {
		t.Fatal("compatible update lost the resource collection")
	}
	rscKey = "patch"
	if retry := call("PUT", resourcePath, patch, worker.Session, 200); !strings.Contains(retry.Body.String(), `"duplicate":true`) {
		t.Fatal("compatible registry update did not preserve request idempotency")
	}
	rscKey = "clear"
	clear := fmt.Sprintf(`{"revision":3,"resourceRevision":3,"mode":"snapshot","observedAt":%d,"items":[]}`, now)
	call("PUT", resourcePath, clear, worker.Session, 200)
	if read := call("GET", path+"/resources/position", "", "", 200); !strings.Contains(read.Body.String(), `"items":[]`) {
		t.Fatal("empty authoritative snapshot did not clear the collection")
	}
	call("PUT", "/agent/capabilities", `{"revision":3,"capabilities":[]}`, worker.Session, 200)
	call("PUT", "/agent/state", state, worker.Session, 409)
	call("POST", "/agent/reports", report, worker.Session, 409)
	if latest := call("GET", path+"/capability-data", "", "", 200); strings.TrimSpace(latest.Body.String()) != "[]" {
		t.Fatal(latest.Body)
	}
	if history := call("GET", path+"/capabilities/latency/history", "", "", 200); !strings.Contains(history.Body.String(), `"value":"1.001"`) {
		t.Fatal(history.Body)
	}
	// Give the original owner a fresh observation and verify that a takeover
	// starts a new revision with no actual state inherited from the old process.
	call("PUT", "/agent/capabilities", strings.Replace(observerRegistry, `"revision":1`, `"revision":4`, 1), worker.Session, 200)
	oldState := fmt.Sprintf(`{"revision":5,"states":[{"id":"broker","value":true,"observedAt":%d}]}`, now)
	call("PUT", "/agent/state", oldState, worker.Session, 200)
	if _, err := stores.Control.Write.ExecContext(t.Context(), "UPDATE agent_instances SET last_seen=0 WHERE instance_id='reporter'"); err != nil {
		t.Fatal(err)
	}
	if got := call("GET", path+"/capabilities", "", "", 200); !strings.Contains(got.Body.String(), `"status":"offline"`) {
		t.Fatal(got.Body)
	}
	if takeover := call("PUT", "/agent/capabilities", strings.Replace(observerRegistry, `"revision":1`, `"revision":5`, 1), observer.Session, 200); !strings.Contains(takeover.Body.String(), `"revision":6`) {
		t.Fatal(takeover.Body)
	}
	if got := call("GET", path+"/capabilities", "", "", 200); strings.Contains(got.Body.String(), `"actual"`) {
		t.Fatalf("replacement publisher inherited prior actual state: %s", got.Body)
	}
	newState := strings.Replace(oldState, `"revision":5`, `"revision":6`, 1)
	call("PUT", "/agent/state", newState, worker.Session, 409)
	call("PUT", "/agent/state", newState, observer.Session, 200)
	declared := fmt.Sprintf(`{"revision":6,"records":[{"id":"broker-next","capabilityId":"broker","observedAt":%d,"value":true}]}`, now)
	call("POST", "/agent/reports", declared, worker.Session, 409)
	call("POST", "/agent/reports", declared, observer.Session, 200)
}
