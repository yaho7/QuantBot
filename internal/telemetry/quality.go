package telemetry

import (
	"encoding/json"
	"math/big"
	"slices"
	"strconv"
)

type distribution struct {
	Count  int      `json:"count"`
	Mean   string   `json:"mean"`
	Median string   `json:"median"`
	P90    string   `json:"p90"`
	P95    string   `json:"p95"`
	P99    string   `json:"p99"`
	Values []string `json:"values"`
}
type qualityGroup struct {
	StrategyID  string                  `json:"strategyId"`
	Strategy    string                  `json:"strategy"`
	Account     string                  `json:"account"`
	Environment string                  `json:"environment"`
	Instrument  string                  `json:"instrument"`
	Currency    string                  `json:"currency"`
	Reference   string                  `json:"reference"`
	Measures    map[string]distribution `json:"measures"`
}

func summarize(values []*big.Rat) distribution {
	n := len(values)
	slices.SortFunc(values, (*big.Rat).Cmp)
	sum := new(big.Rat)
	samples := make([]string, n)
	for i, v := range values {
		sum.Add(sum, v)
		samples[i] = decimalString(v, 8)
	}
	median := new(big.Rat).Add(values[(n-1)/2], values[n/2])
	rank := func(p int) string { return samples[(n*p+99)/100-1] }
	return distribution{n, decimalString(sum.Quo(sum, big.NewRat(int64(n), 1)), 8), decimalString(median.Quo(median, big.NewRat(2, 1)), 8), rank(90), rank(95), rank(99), samples}
}

// Use exact rationals up to the display boundary. No candles, quotes from
// another trade, or order instructions can stand in for execution evidence.
func executionQuality(rows []tradingRow) ([]qualityGroup, error) {
	type key struct{ strategy, account, instrument, currency, reference string }
	indexes := map[key]int{}
	var groups []qualityGroup
	var observations []map[string][]*big.Rat
	for i := range rows {
		row := &rows[i]
		if row.Semantic != "fill" && row.Semantic != "order_event" && row.Semantic != "order" {
			continue
		}
		var v map[string]json.RawMessage
		if err := json.Unmarshal(row.Value, &v); err != nil {
			return nil, err
		}
		field := func(k string) string {
			raw := v[k]
			if len(raw) == 0 {
				return ""
			}
			if raw[0] != '"' {
				return string(raw)
			}
			var str string
			if json.Unmarshal(raw, &str) != nil {
				return ""
			}
			return str
		}
		k := key{row.StrategyID, row.Associations.AccountID, row.Associations.InstrumentID, field("currency"), field("reference_type")}
		measures := map[string]*big.Rat{}
		delay := func(name, start, end string) {
			a, ea := strconv.ParseInt(field(start), 10, 64)
			b, eb := strconv.ParseInt(field(end), 10, 64)
			if ea == nil && eb == nil && a > 0 && b >= a {
				measures[name] = big.NewRat(b-a, 1)
			}
		}
		delay("submission_ms", "signal_at", "submitted_at")
		delay("acknowledgement_ms", "submitted_at", "acknowledged_at")
		delay("first_fill_ms", "submitted_at", "first_fill_at")
		delay("complete_fill_ms", "submitted_at", "completed_at")
		bid, ok := new(big.Rat).SetString(field("bid"))
		ask, valid := new(big.Rat).SetString(field("ask"))
		if ok && valid && ask.Cmp(bid) >= 0 {
			measures["spread"] = new(big.Rat).Sub(ask, bid)
		}
		if row.Semantic == "fill" {
			delay("fill_ms", "submitted_at", "occurred_at")
			ref, ok := new(big.Rat).SetString(field("reference_price"))
			price, valid := new(big.Rat).SetString(field("fill_price"))
			if ok && valid && ref.Sign() > 0 && k.reference != "" && field("quantity_type") == "incremental" {
				diff := new(big.Rat).Sub(price, ref)
				if field("side") == "sell" {
					diff.Neg(diff)
				}
				measures["bps"] = new(big.Rat).Quo(new(big.Rat).Mul(diff, big.NewRat(10000, 1)), ref)
				qty, present := new(big.Rat).SetString(field("fill_quantity"))
				multiplier, known := new(big.Rat).SetString(field("multiplier"))
				if present && known && k.currency != "" {
					cost := new(big.Rat).Mul(diff, qty)
					cost.Mul(cost, multiplier)
					if cost.Sign() >= 0 {
						measures["adverse_cost"] = cost
					} else {
						measures["improvement"] = cost.Neg(cost)
					}
				}
			}
		}
		if len(measures) == 0 {
			continue
		}
		idx, exists := indexes[k]
		if !exists {
			idx = len(groups)
			indexes[k] = idx
			groups = append(groups, qualityGroup{k.strategy, row.Strategy, k.account, row.Environment, k.instrument, k.currency, k.reference, make(map[string]distribution)})
			observations = append(observations, make(map[string][]*big.Rat))
		}
		row.Quality = make(map[string]string)
		for name, x := range measures {
			observations[idx][name] = append(observations[idx][name], x)
			row.Quality[name] = decimalString(x, 8)
		}
	}
	for i, values := range observations {
		for name, points := range values {
			groups[i].Measures[name] = summarize(points)
		}
	}
	return groups, nil
}
