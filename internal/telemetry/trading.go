package telemetry

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/yaho7/QuantBot/internal/httpapi"
)

type tradingRow struct {
	Quality      map[string]string `json:"quality,omitempty"`
	ID           string            `json:"id"`
	StrategyID   string            `json:"strategyId"`
	Strategy     string            `json:"strategy"`
	InstanceID   string            `json:"instanceId"`
	Environment  string            `json:"environment"`
	Semantic     string            `json:"semantic"`
	ObservedAt   int64             `json:"observedAt"`
	ReceivedAt   int64             `json:"receivedAt"`
	OccurredAt   int64             `json:"occurredAt,omitempty"`
	Value        json.RawMessage   `json:"value"`
	Associations Associations      `json:"associations"`
	Stale        bool              `json:"stale"`
}
type tradingPage struct {
	Quality []qualityGroup `json:"quality,omitempty"`
	Rows    []tradingRow   `json:"rows"`
	More    bool           `json:"more"`
}

const resourceProjection = `SELECT r.resource_id,s.id,s.name,r.instance_id,s.mode,
 json_extract(d.definition,'$.capability.trading.semantic'),r.observed_at,r.received_at,0,r.value,r.links,
 min(r.observed_at,coalesce(json_extract(r.value,'$.synced_at'),r.observed_at)) + 1000*coalesce(json_extract(d.definition,'$.capability.stale_after_seconds'),60)<=?
 FROM control_definitions d JOIN strategies s ON s.id=d.strategy_id
 JOIN resource_items r ON r.strategy_id=d.strategy_id AND r.capability_id=d.control_id AND r.since_revision=d.since_revision
 WHERE s.archived_at IS NULL AND json_extract(d.definition,'$.capability.trading.version')=1`

const eventProjection = `SELECT r.record_id,s.id,s.name,r.instance_id,s.mode,r.semantic,r.observed_at,r.received_at,r.occurred_at,r.value,r.links,0
 FROM trading_events r JOIN strategies s ON s.id=r.strategy_id
 WHERE s.archived_at IS NULL`

func (s *Service) tradingRows(ctx context.Context, query string, args ...any) ([]tradingRow, error) {
	rows, err := s.stores.Control.Read.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []tradingRow{}
	for rows.Next() {
		var item tradingRow
		var value, links string
		if err := rows.Scan(&item.ID, &item.StrategyID, &item.Strategy, &item.InstanceID, &item.Environment, &item.Semantic, &item.ObservedAt, &item.ReceivedAt, &item.OccurredAt, &value, &links, &item.Stale); err != nil {
			return nil, err
		}
		item.Value = json.RawMessage(value)
		if err := json.Unmarshal([]byte(links), &item.Associations); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func integerParam(q url.Values, key string, fallback int64) int64 {
	if !q.Has(key) {
		return fallback
	}
	n, err := strconv.ParseInt(q.Get(key), 10, 64)
	if err != nil {
		return -1
	}
	return n
}

// Keep projection expressions static. Only bound values come from the client.
func (s *Service) tradingFeed(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	q := r.URL.Query()
	limit, offset := integerParam(q, "limit", 50), integerParam(q, "offset", 0)
	from, to := integerParam(q, "from", 0), integerParam(q, "to", 1<<63-1)
	if limit < 1 || limit > 200 || offset < 0 || offset > 100000 || from < 0 || to <= from {
		httpapi.Error(w, 400, "invalid_range", "Check time range, limit and offset")
		return
	}
	query := eventProjection
	var args []any
	at, semantic, order := "r.occurred_at", "r.semantic", "r.occurred_at DESC,r.seq DESC"
	switch q.Get("view") {
	case "resources":
		query = resourceProjection
		args = append(args, time.Now().UnixMilli())
		at, semantic, order = "r.observed_at", "json_extract(d.definition,'$.capability.trading.semantic')", "r.observed_at DESC,r.strategy_id,r.capability_id,r.resource_id"
	case "fills":
		// Corrections supersede the original even when a filter excludes the newer row.
		query += ` AND r.semantic='fill' AND NOT EXISTS(SELECT 1 FROM trading_events n
 WHERE n.semantic='fill' AND n.strategy_id=r.strategy_id AND n.account_id=r.account_id AND n.fill_id=r.fill_id AND n.version>r.version)`
	case "events", "":
	default:
		httpapi.Error(w, 400, "invalid_view", "Unknown projection")
		return
	}
	query += " AND " + at + ">=? AND " + at + "<?"
	args = append(args, from, to)
	for _, filter := range [][2]string{{"strategyId", "r.strategy_id"}, {"account", "json_extract(r.links,'$.account_id')"}, {"environment", "s.mode"}, {"status", "json_extract(r.value,'$.status')"}, {"semantic", semantic}, {"symbol", "json_extract(r.links,'$.symbol')"}, {"instrument", "json_extract(r.links,'$.instrument_id')"}, {"order", "json_extract(r.links,'$.order_id')"}, {"trace", "json_extract(r.links,'$.trace_id')"}} {
		if v := q.Get(filter[0]); v != "" {
			query += " AND " + filter[1] + "=?"
			args = append(args, v)
		}
	}
	items, err := s.tradingRows(ctx, query+" ORDER BY "+order+" LIMIT ? OFFSET ?", append(args, limit+1, offset)...)
	if err != nil {
		writeError(w, err)
		return
	}
	page := tradingPage{Rows: items[:min(len(items), int(limit))], More: len(items) > int(limit)}
	if q.Get("view") == "fills" || q.Get("semantic") == "order" {
		page.Quality, err = executionQuality(page.Rows)
		if err != nil {
			writeError(w, err)
			return
		}
	}
	httpapi.JSON(w, 200, page)
}

type balance struct {
	AccountID    string `json:"account_id"`
	Broker       string `json:"broker"`
	Currency     string `json:"currency"`
	Equity       string `json:"equity"`
	Cash         string `json:"cash"`
	Buying       string `json:"buying_power"`
	Daily        string `json:"daily_pnl"`
	Primary      bool   `json:"primary"`
	Completeness string `json:"completeness"`
}
type accountView struct {
	AccountID   string       `json:"accountId"`
	Environment string       `json:"environment"`
	Status      string       `json:"status"`
	Selected    int          `json:"selected"`
	Sources     []tradingRow `json:"sources"`
}
type total struct {
	Environment string `json:"environment"`
	Currency    string `json:"currency"`
	Count       int    `json:"count"`
	Equity      string `json:"equity,omitempty"`
	Cash        string `json:"cash,omitempty"`
	Buying      string `json:"buyingPower,omitempty"`
	Cohort      string `json:"cohort"`
	sources     []tradingRow
	Daily       string `json:"dailyPnl,omitempty"`
}
type portfolio struct {
	Accounts []accountView `json:"accounts"`
	Totals   []total       `json:"totals"`
	Excluded int           `json:"excluded"`
}

func decimalString(n *big.Rat, scale int) string {
	v := strings.TrimRight(strings.TrimRight(n.FloatString(scale), "0"), ".")
	if v == "-0" {
		return "0"
	}
	return v
}
func sumKnown(left, right string) string {
	a, ok := new(big.Rat).SetString(left)
	b, valid := new(big.Rat).SetString(right)
	if !ok || !valid {
		return ""
	}
	return decimalString(a.Add(a, b), 18)
}

func accountProjection(rows []tradingRow) (portfolio, error) {
	p := portfolio{Accounts: []accountView{}, Totals: []total{}}
	accounts := map[[2]string]int{}
	for _, r := range rows {
		key := [2]string{r.Environment, r.Associations.AccountID}
		i, ok := accounts[key]
		if !ok {
			i = len(p.Accounts)
			accounts[key] = i
			p.Accounts = append(p.Accounts, accountView{Environment: key[0], AccountID: key[1], Selected: -1})
		}
		a := &p.Accounts[i]
		a.Sources = append(a.Sources, r)
	}
	groups := map[[2]string]int{}
	for i := range p.Accounts {
		a := &p.Accounts[i]
		var first, selected balance
		primaries := 0
		for j, r := range a.Sources {
			var b balance
			if err := json.Unmarshal(r.Value, &b); err != nil {
				return p, err
			}
			if j == 0 {
				first = b
			}
			if first.Currency != b.Currency || first.Broker != b.Broker {
				a.Status = "identity_conflict"
			}
			if b.Primary {
				primaries++
				selected = b
				a.Selected = j
			}
		}
		switch {
		case a.Status != "":
			a.Selected = -1
		case primaries > 1:
			a.Status = "source_conflict"
			a.Selected = -1
		case primaries == 0:
			a.Status = "no_primary"
		case a.Sources[a.Selected].Stale:
			a.Status = "stale"
		case selected.Completeness == "partial" || selected.Completeness == "unknown" || selected.Equity == "":
			a.Status = "incomplete"
		default:
			a.Status = "current"
		}
		if a.Status != "current" {
			p.Excluded++
			continue
		}
		key := [2]string{a.Environment, selected.Currency}
		idx, ok := groups[key]
		if !ok {
			idx = len(p.Totals)
			groups[key] = idx
			p.Totals = append(p.Totals, total{Environment: key[0], Currency: key[1], Equity: "0", Daily: "0", Cash: "0", Buying: "0"})
		}
		t := &p.Totals[idx]
		t.Count++
		t.sources = append(t.sources, a.Sources[a.Selected])
		t.Cash = sumKnown(t.Cash, selected.Cash)
		t.Buying = sumKnown(t.Buying, selected.Buying)
		t.Equity = sumKnown(t.Equity, selected.Equity)
		t.Daily = sumKnown(t.Daily, selected.Daily)
	}
	// Bind a cached curve to the same reporting instances as the displayed balances.
	for i, group := range p.Totals {
		h := sha256.New()
		for _, src := range group.sources {
			h.Write([]byte(src.Associations.AccountID + "\x00" + src.StrategyID + "\x00" + src.InstanceID + "\x00"))
		}
		p.Totals[i].Cohort = hex.EncodeToString(h.Sum(nil))
	}
	slices.SortFunc(p.Totals, func(a, b total) int { return strings.Compare(a.Environment+a.Currency, b.Environment+b.Currency) })
	return p, nil
}

func (s *Service) accounts(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	if p, ok := s.loadPortfolio(ctx, w); ok {
		httpapi.JSON(w, 200, p)
	}
}

func (s *Service) loadPortfolio(ctx context.Context, w http.ResponseWriter) (portfolio, bool) {
	rows, err := s.tradingRows(ctx, resourceProjection+` AND json_extract(d.definition,'$.capability.trading.semantic')='account_snapshot' ORDER BY s.mode,r.resource_id,s.id LIMIT 2001`, time.Now().UnixMilli())
	if err != nil {
		writeError(w, err)
		return portfolio{}, false
	}
	if len(rows) > 2000 {
		httpapi.Error(w, 413, "account_capacity", "Too many snapshots for a complete portfolio")
		return portfolio{}, false
	}
	result, err := accountProjection(rows)
	if err != nil {
		writeError(w, err)
		return portfolio{}, false
	}
	return result, true
}
