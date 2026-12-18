package telemetry

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"regexp"
	"time"

	"github.com/yaho7/QuantBot/internal/httpapi"
	"github.com/yaho7/QuantBot/internal/storage/metricsdb"
)

type equityPoint struct {
	At       int64  `json:"at"`
	Equity   string `json:"equity"`
	Change   string `json:"change"`
	Drawdown string `json:"drawdownPct,omitempty"`
}

var currencyCode = regexp.MustCompile("^[A-Z][A-Z0-9]{2,9}$")

func (s *Service) curve(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	env, currency := q.Get("environment"), q.Get("currency")
	hours := integerParam(q, "hours", 24)
	step := map[int64]int64{1: minute, 24: 5 * minute, 168: 60 * minute, 720: 60 * minute}[hours]
	if step == 0 || (env != "paper" && env != "live") || !currencyCode.MatchString(currency) {
		httpapi.Error(w, 400, "invalid_curve", "Specify environment, currency and 1, 24, 168 or 720 hours")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	p, ok := s.loadPortfolio(ctx, w)
	if !ok {
		return
	}
	for _, g := range p.Totals {
		if g.Environment != env || g.Currency != currency {
			continue
		}
		if g.Count > 64 {
			httpapi.Error(w, 413, "curve_capacity", "More than 64 reporting accounts")
			return
		}
		end := time.Now().UnixMilli() + 1
		start := bucketAt(end-hours*60*minute, step)
		points, err := s.commonCloses(ctx, g, start, end, step)
		if err != nil {
			writeError(w, err)
			return
		}
		httpapi.JSON(w, 200, map[string]any{"cohort": g.Cohort, "accounts": g.Count, "points": points, "resolutionMs": step})
		return
	}
	httpapi.Error(w, 404, "no_balance", "No current group")
}

// Take one read snapshot across the cohort. Never fill a hole using the last
// known price or a partial total. A bucket is labelled by its UTC start.
func (s *Service) commonCloses(ctx context.Context, g total, start, end, step int64) ([]equityPoint, error) {
	tx, err := s.stores.Metrics.Read.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	q := metricsdb.New(tx)
	type bucket struct {
		total *big.Rat
		count int
	}
	buckets := map[int64]bucket{}
	for _, src := range g.sources {
		rows, err := q.ListRollups(ctx, metricsdb.ListRollupsParams{
			StrategyID: src.StrategyID, InstanceID: src.InstanceID, Kind: "equity", Series: seriesKey(src.Associations.AccountID, g.Currency),
			Resolution: step, StartAt: start, EndAt: end, Maximum: 1 + (end-start)/step,
		})
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			var a aggregate
			if err := json.Unmarshal([]byte(r.Summary), &a); err != nil {
				return nil, err
			}
			if a.LastAt >= end {
				continue
			}
			v, ok := new(big.Rat).SetString(a.Close)
			if !ok {
				return nil, errors.New("invalid equity close")
			}
			b := buckets[r.Bucket]
			if b.total == nil {
				b.total = new(big.Rat)
			}
			b.total.Add(b.total, v)
			b.count++
			buckets[r.Bucket] = b
		}
	}
	points := []equityPoint{}
	var base, peak *big.Rat
	for at := start; at < end; at += step {
		b := buckets[at]
		if b.count != g.Count {
			continue
		}
		if base == nil {
			base = b.total
		}
		if peak == nil || peak.Cmp(b.total) < 0 {
			peak = b.total
		}
		pt := equityPoint{At: at, Equity: decimalString(b.total, 18), Change: decimalString(new(big.Rat).Sub(b.total, base), 18)}
		if peak.Sign() > 0 {
			diff := new(big.Rat).Sub(peak, b.total)
			pt.Drawdown = decimalString(diff.Mul(diff, big.NewRat(100, 1)).Quo(diff, peak), 8)
		}
		points = append(points, pt)
	}
	return points, nil
}
