package control

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/yaho7/QuantBot/internal/httpapi"
)

// Trading is an optional contract on the existing capability, never a dispatch key.
type Trading struct {
	Version     int    `json:"version"`
	Semantic    string `json:"semantic"`
	AccountID   string `json:"account_id,omitempty"`
	Environment string `json:"environment,omitempty"`
	Scope       string `json:"scope,omitempty"`
	Manual      *bool  `json:"includes_manual,omitempty"`
}

//go:embed trading.json
var TradingSchema []byte

var accountID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,30}:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`)

var profileKinds = map[string]string{
	"resource":  "account_snapshot allocation instrument account_position strategy_position order reconciliation risk analysis execution_quality",
	"event":     "order_event fill cash_flow signal decision incident",
	"state":     "market_connection broker_connection execution_state risk reconciliation",
	"metric":    "account_equity available_funds strategy_equity execution_quality market_latency market_age market_rate rate_limited market_errors scan_frequency scan_count loop_ms signal_ms feature_ms inference_ms risk_ms decision_backlog submission_ms acknowledgement_ms fill_ms pending_orders failed_orders unknown_orders account_sync_age report_latency backlog claim_ms execution_ms receipt_ms drawdown return_rate",
	"action":    "pause_entries resume_entries pause_strategy update_parameters cancel_orders close_position close_all reconcile refresh_snapshot reset_error",
	"parameter": "update_parameters",
}

var tradingSchemas = sync.OnceValues(func() (map[string]*jsonschema.Schema, error) {
	const url = "https://quantbot.local/api/agent/schemas/trading.json"
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(TradingSchema))
	if err != nil {
		return nil, err
	}
	compiler := jsonschema.NewCompiler()
	if err := compiler.AddResource(url, doc); err != nil {
		return nil, err
	}
	out := make(map[string]*jsonschema.Schema)
	for _, key := range strings.Fields(profileKinds["resource"] + " " + profileKinds["event"]) {
		schema, err := compiler.Compile(url + "#/$defs/" + key)
		if err != nil {
			return nil, err
		}
		out[key] = schema
	}
	return out, nil
})

func (c Capability) tradingObject() bool {
	return c.Trading != nil && (c.Kind == "resource" || c.Kind == "event")
}

func (c Capability) validateTrading() error {
	t := c.Trading
	if t == nil {
		return nil
	}
	if t.Version != 1 || !slices.Contains(strings.Fields(profileKinds[c.Kind]), t.Semantic) {
		return errors.New("unsupported trading version or semantic for this kind")
	}
	if c.tradingObject() {
		if c.ValueType != "object" || c.ValueSchema != nil || !c.Constraints.empty() {
			return errors.New("trading objects use the standard object schema")
		}
		if _, err := tradingSchemas(); err != nil {
			return err
		}
	}
	if t.AccountID != "" && !accountID.MatchString(t.AccountID) || t.Environment != "" && t.Environment != "paper" && t.Environment != "live" {
		return errors.New("invalid trading account or environment")
	}
	if !c.IsControl() && (t.Manual != nil || t.Scope != "") {
		return errors.New("scope is for controls only")
	}
	if c.IsControl() && (c.Command != "" && c.Command != c.ID || !c.Writable) {
		return errors.New("trading controls must be direct and writable")
	}
	if slices.Contains([]string{"close_position", "close_all", "cancel_orders"}, t.Semantic) {
		if t.AccountID == "" || t.Environment == "" || strings.TrimSpace(t.Scope) == "" || len(t.Scope) > 160 || t.Manual == nil || !c.Confirm || c.Risk != "high" && c.Risk != "critical" || c.InputSchema != nil || len(c.AtomicBatch) > 0 {
			return errors.New("closing and cancelling require a fixed account, environment, scope, includes_manual, high risk and confirmation")
		}
	}
	return nil
}

func (t Trading) validateObject(raw json.RawMessage) error {
	schemas, err := tradingSchemas()
	if err != nil {
		return err
	}
	var data map[string]any
	if err := httpapi.Decode(raw, &data); err != nil {
		return err
	}
	if err := schemas[t.Semantic].Validate(data); err != nil {
		return fmt.Errorf("invalid trading v1 %s object", t.Semantic)
	}
	if t.AccountID != "" && data["account_id"] != t.AccountID {
		return errors.New("account outside declaration")
	}
	if env, ok := data["environment"]; ok && env != t.Environment {
		return errors.New("account environment outside declaration")
	}
	for key, v := range data {
		if strings.HasSuffix(key, "_at") {
			n, ok := v.(json.Number)
			if !ok {
				return errors.New("invalid timestamp")
			}
			if at, err := n.Int64(); err != nil || at > time.Now().Add(2*time.Minute).UnixMilli() {
				return errors.New("invalid trading timestamp")
			}
		}
	}
	return nil
}
