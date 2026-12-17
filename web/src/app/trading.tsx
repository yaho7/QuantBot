import type { QualityGroup } from "../components/execution-quality";
import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RelatedRecords } from "../components/related-records";
import { resource, type Strategy } from "../shared/api";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { Link } from "../shared/page-links";
import {
  Badge,
  Choices,
  decimalText,
  ErrorView,
  Loading,
  Modal,
  timestamp,
} from "../shared/ui";
import "../styles/trading.css";
import { Page } from "./App";

const ExecutionQuality = lazy(() => import("../components/execution-quality"));
export type TradingRow = {
  quality?: Record<string, string>;
  id: string;
  strategyId: string;
  strategy: string;
  instanceId: string;
  environment: "paper" | "live";
  semantic: string;
  observedAt: number;
  occurredAt?: number;
  receivedAt: number;
  stale: boolean;
  value: Record<string, unknown>;
  associations: Record<string, string>;
};
type Portfolio = {
  accounts: {
    accountId: string;
    environment: "paper" | "live";
    status: string;
    selected: number;
    sources: TradingRow[];
  }[];
  totals: {
    environment: "paper" | "live";
    currency: string;
    equity: string;
    dailyPnl?: string;
    count: number;
  }[];
  excluded: number;
};
const balances = {
  ...resource<Portfolio>("/trading/accounts"),
  refetchInterval: 10000,
};
const holdings = {
  allocation: [
    "currency",
    "allocated",
    "equity",
    "pnl",
    "drawdown",
    "risk_status",
  ],
  account_position: [
    "symbol",
    "ownership",
    "direction",
    "exposure_direction",
    "quantity",
    "average_cost",
    "price",
    "market_value",
    "unrealized_pnl",
  ],
  strategy_position: [
    "symbol",
    "direction",
    "exposure_direction",
    "quantity",
    "average_cost",
    "price",
    "unrealized_pnl",
    "reason",
  ],
  reconciliation: [
    "symbol",
    "status",
    "broker_quantity",
    "strategy_quantity",
    "difference",
    "allow_open",
    "allow_reduce",
    "locked",
  ],
  risk: ["status", "reason", "allow_open", "allow_reduce", "locked"],
  analysis: [
    "strategy_status",
    "decision",
    "reason",
    "model_version",
    "score",
    "confidence",
    "expected_return",
  ],
  instrument: [
    "symbol",
    "instrument_id",
    "asset_type",
    "currency",
    "exposure_direction",
  ],
  execution_quality: [
    "fill_rate",
    "partial_rate",
    "rejection_rate",
    "cancellation_rate",
    "submission_ms",
    "acknowledgement_ms",
  ],
};
const orderFields = [
  "symbol",
  "side",
  "status",
  "order_id",
  "requested_quantity",
  "filled_quantity",
  "average_fill_price",
  "raw_status",
];
const columns: Record<string, string[]> = {
  ...holdings,
  order: orderFields,
  order_event: orderFields,
  fill: [
    "symbol",
    "side",
    "fill_quantity",
    "quantity_type",
    "fill_price",
    "fees",
    "fee_currency",
    "realized_pnl",
  ],
  incident: ["code", "severity", "status", "reason"],
};
const statuses = [
  "created",
  "submitted",
  "accepted",
  "partially_filled",
  "filled",
  "pending_cancel",
  "cancelled",
  "rejected",
  "expired",
  "replaced",
  "unknown",
];
const tradeFields = [
  "order",
  "order_event",
  "fill",
  "events",
  "incident",
] as const;

export function TradingLinks() {
  const { t } = useLanguage();
  return (
    <div className="flex items-center gap-1">
      {(
        [
          ["/accounts", "accounts"],
          ["/orders", "execution"],
        ] as const
      ).map(([url, name]) => (
        <Link
          key={url}
          className={buttonVariants({ variant: "outline", size: "sm" })}
          to={url}
        >
          {t(name)}
        </Link>
      ))}
    </div>
  );
}

export function PortfolioTotals({ compact = false }: { compact?: boolean }) {
  const { t } = useLanguage();
  const query = useQuery(balances);
  if (query.error) return <ErrorView error={query.error} />;
  if (!query.data) return compact ? null : <Loading />;
  const { totals, excluded, accounts } = query.data;
  if (!accounts.length)
    return compact ? null : <p className="empty-inline">{t("missing")}</p>;
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {totals.map((group) => (
          <section
            key={group.environment + group.currency}
            className="monitor-panel grid min-w-0 gap-2 p-4 tabular-nums"
          >
            <div className="flex items-center justify-between text-sm">
              <span>
                {t("accountTotal")} · {group.count}
              </span>
              <Badge tone={group.environment === "live" ? "warning" : ""}>
                {t(group.environment)}
              </Badge>
            </div>
            <strong className="break-all text-2xl tracking-tight">
              {decimalText(group.equity)}{" "}
              <small className="text-sm text-muted-foreground">
                {group.currency}
              </small>
            </strong>
            <div className="text-sm">
              {t("dailyPnl")}{" "}
              <span
                className={
                  group.dailyPnl?.startsWith("-")
                    ? "danger"
                    : group.dailyPnl
                      ? "success"
                      : ""
                }
              >
                {decimalText(group.dailyPnl)}
              </span>
            </div>
          </section>
        ))}
      </div>
      {excluded > 0 && (
        <Link to="/accounts" className="text-sm text-(--warning)">
          {excluded} {t("excludedAccounts")}
        </Link>
      )}
    </div>
  );
}

function RowDetail({ row, close }: { row: TradingRow; close: () => void }) {
  const { t } = useLanguage();
  const display = useDisplay();
  return (
    <Modal
      open
      title={t("tradeDetails")}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <p className="mb-3 break-all text-sm">
        <Badge>{t(row.environment)}</Badge> {row.strategy} · {row.instanceId}
      </p>
      <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 text-sm tabular-nums">
        {Object.entries({ ...row.value, ...row.quality }).map(([k, v]) => (
          <div className="contents" key={k}>
            <dt className="break-words text-muted-foreground">
              {display.field(k)}
            </dt>
            <dd className="break-words">
              {k.endsWith("_at") && typeof v === "number"
                ? timestamp(v)
                : display.tableValue(k, v)}
            </dd>
          </div>
        ))}
        <dt>{display.field("Observed at")}</dt>
        <dd>{timestamp(row.observedAt)}</dd>
        <dt>{t("tradeReceived")}</dt>
        <dd>{timestamp(row.receivedAt)}</dd>
      </dl>
      <div className="mt-4 flex flex-wrap gap-3 break-all border-t pt-3">
        <RelatedRecords
          strategyId={row.strategyId}
          associations={row.associations}
        />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t("tradeHint")}</p>
    </Modal>
  );
}

function TradeTable({ rows, kind }: { rows: TradingRow[]; kind: string }) {
  const { t } = useLanguage();
  const d = useDisplay();
  const [selected, setSelected] = useState<TradingRow>();
  if (!rows.length) return <p className="empty-inline">{t("missing")}</p>;
  const keys = columns[kind] ?? ["symbol", "status", "reason"];
  return (
    <div className="monitor-panel min-w-0 overflow-hidden tabular-nums">
      <Table className="trade-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("tradeOpen")}</TableHead>
            <TableHead>
              {rows[0]?.occurredAt ? t("tradeTime") : d.field("Observed at")}
            </TableHead>
            <TableHead>{t("strategy")}</TableHead>
            <TableHead>{t("accounts")}</TableHead>
            {keys.map((k) => (
              <TableHead key={k}>{d.field(k)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={[row.strategyId, row.id, row.semantic, i].join(":")}>
              <TableCell>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSelected(row)}
                >
                  {kind === "events"
                    ? d.field(d.kind(row.semantic))
                    : t("tradeOpen")}
                </Button>
              </TableCell>
              <TableCell>
                {timestamp(row.occurredAt ?? row.observedAt)}{" "}
                {row.stale && <Badge tone="warning">{t("staleData")}</Badge>}
              </TableCell>
              <TableCell>
                <Link to={"/strategies/" + row.strategyId}>{row.strategy}</Link>
              </TableCell>
              <TableCell>
                <Badge tone={row.environment === "live" ? "warning" : ""}>
                  {t(row.environment)}
                </Badge>{" "}
                {row.associations.account_id ?? "—"}
              </TableCell>
              {keys.map((k) => {
                const v =
                  row.value[k] ??
                  (k === "symbol" ? row.value.instrument_id : null);
                const value = d.tableValue(k, v);
                const warning =
                  k === "status" &&
                  [
                    "mismatch",
                    "unknown",
                    "rejected",
                    "stale",
                    "open",
                    "unavailable",
                  ].includes(String(v));
                return (
                  <TableCell
                    data-label={d.field(k)}
                    className="max-w-64 truncate"
                    title={value}
                    key={k}
                  >
                    {warning ? <Badge tone="warning">{value}</Badge> : value}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {selected && (
        <RowDetail row={selected} close={() => setSelected(undefined)} />
      )}
    </div>
  );
}

export function TradingFeed({
  kind,
  filters = {},
  size = 30,
  quiet = false,
}: {
  kind: string;
  filters?: Record<string, string>;
  size?: number;
  quiet?: boolean;
}) {
  const { t } = useLanguage();
  const [page, setPage] = useState(0);
  const view =
    kind === "fill"
      ? "fills"
      : kind === "events" || kind === "order_event" || kind === "incident"
        ? "events"
        : "resources";
  const params = new URLSearchParams({
    ...filters,
    view,
    limit: String(size),
    offset: String(size * page),
  });
  if (kind !== "events") params.set("semantic", kind);
  const result = useQuery({
    ...resource<{
      rows: TradingRow[];
      more: boolean;
      quality?: QualityGroup[];
    }>("/trading/feed?" + params),
    refetchInterval: view === "resources" && !page ? 15000 : false,
  });
  if (result.error) return <ErrorView error={result.error} />;
  if (!result.data) return quiet ? null : <Loading />;
  const { rows, more } = result.data;
  if (quiet && !rows.length) return null;
  return (
    <section className="grid min-w-0 gap-3">
      {quiet && <h2>{t("fills")}</h2>}
      <TradeTable rows={rows} kind={kind} />
      {!quiet && !!result.data.quality?.length && (
        <Suspense fallback={<Loading />}>
          <ExecutionQuality groups={result.data.quality} />
        </Suspense>
      )}
      {!quiet && (more || page > 0) && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            {t("newerPage")}
          </Button>
          <Button
            variant="outline"
            disabled={!more}
            onClick={() => setPage(page + 1)}
          >
            {t("olderPage")}
          </Button>
        </div>
      )}
    </section>
  );
}

function Holdings({ filters }: { filters: Record<string, string> }) {
  const d = useDisplay();
  const { t } = useLanguage();
  const [type, setType] = useState("allocation");
  return (
    <section className="grid min-w-0 gap-3">
      <Choices
        label={t("tradeMonitor")}
        options={Object.keys(holdings).map((k) => ({
          label: d.field(k),
          value: k,
        }))}
        value={type}
        select={setType}
      />
      <TradingFeed
        key={type + JSON.stringify(filters)}
        filters={filters}
        kind={type}
      />
    </section>
  );
}

export function Accounts() {
  const { t } = useLanguage();
  const d = useDisplay();
  const { data } = useQuery(balances);
  const [focus, setFocus] = useState("");
  const [selected, setSelected] = useState<TradingRow>();
  const active = data?.accounts.find(
    (a) => a.environment + a.accountId === focus,
  );
  return (
    <Page title={t("accounts")} actions={<TradingLinks />}>
      <PortfolioTotals />
      {!!data?.accounts.length && (
        <>
          <div className="monitor-panel min-w-0 overflow-hidden">
            <Table className="trade-table">
              <TableHeader>
                <TableRow>
                  {[
                    t("accounts"),
                    t("status"),
                    t("tradeSource"),
                    t("equity"),
                    d.field("cash"),
                    d.field("buying_power"),
                    d.field("utilization"),
                    d.field("broker_status"),
                    d.field("risk_status"),
                    d.field("Observed at"),
                  ].map((k) => (
                    <TableHead key={k}>{k}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.accounts.flatMap((a) =>
                  a.sources.map((row, index) => {
                    const key = a.environment + a.accountId;
                    return (
                      <TableRow
                        key={key + index}
                        data-state={focus === key ? "selected" : undefined}
                      >
                        <TableCell>
                          <Button
                            variant="ghost"
                            data-account=""
                            onClick={() => setFocus(key === focus ? "" : key)}
                          >
                            <Badge
                              tone={a.environment === "live" ? "warning" : ""}
                            >
                              {t(a.environment)}
                            </Badge>
                            {d.value(row.value.display_name)} · {a.accountId}
                          </Button>
                        </TableCell>
                        <TableCell>
                          <Badge
                            tone={
                              a.status === "current" ? "success" : "warning"
                            }
                          >
                            {d.field(a.status)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="link"
                            onClick={() => setSelected(row)}
                          >
                            {row.strategy}{" "}
                            {index === a.selected
                              ? "· " + t("tradePrimary")
                              : ""}
                          </Button>
                        </TableCell>
                        {[
                          "equity",
                          "cash",
                          "buying_power",
                          "utilization",
                          "broker_status",
                          "risk_status",
                        ].map((k) => (
                          <TableCell key={k} data-label={d.field(k)}>
                            {d.value(row.value[k])}{" "}
                            {k === "equity" && d.value(row.value.currency)}
                          </TableCell>
                        ))}
                        <TableCell>
                          {timestamp(row.observedAt)}{" "}
                          {row.stale && t("staleData")}
                        </TableCell>
                      </TableRow>
                    );
                  }),
                )}
              </TableBody>
            </Table>
          </div>
          {active && (
            <div className="flex items-center gap-3">
              <strong>
                {t(active.environment)} · {active.accountId}
              </strong>
              <Button variant="outline" onClick={() => setFocus("")}>
                {t("clearFilters")}
              </Button>
            </div>
          )}
          {selected && (
            <RowDetail row={selected} close={() => setSelected(undefined)} />
          )}
        </>
      )}
      <Holdings
        filters={
          active
            ? { environment: active.environment, account: active.accountId }
            : {}
        }
      />
    </Page>
  );
}

export function StrategyTrading({ strategyId }: { strategyId: string }) {
  const { t } = useLanguage();
  return (
    <section className="grid min-w-0 gap-4">
      <div className="flex items-center justify-between">
        <h2>{t("tradeMonitor")}</h2>
        <Link
          className={buttonVariants({ variant: "outline" })}
          to={"/orders?strategyId=" + strategyId}
        >
          {t("execution")}
        </Link>
      </div>
      <Holdings filters={{ strategyId }} />
      <TradingFeed kind="events" filters={{ strategyId }} size={5} />
    </section>
  );
}

export function Orders() {
  const { t } = useLanguage();
  const d = useDisplay();
  const [search] = useSearchParams();
  const [kind, setKind] = useState<(typeof tradeFields)[number]>("order");
  const strategies = useQuery(resource<Strategy[]>("/strategies"));
  const [filters, setFilters] = useState<Record<string, string>>({
    strategyId: search.get("strategyId") ?? "",
  });
  const options = [
    t("orders"),
    t("tradeHistory"),
    t("fills"),
    t("tradeEvents"),
    t("alerts"),
  ];
  return (
    <Page title={t("execution")} actions={<TradingLinks />}>
      <section className="grid min-w-0 gap-4">
        <Choices
          label={t("tradeMonitor")}
          options={tradeFields.map((value, i) => ({
            label: options[i]!,
            value,
          }))}
          value={kind}
          select={(value) => {
            setKind(value);
            setFilters({ ...filters, status: "" });
          }}
        />
        <form
          className="flex min-w-0 flex-wrap items-center gap-2 [&_input]:w-auto [&_input]:max-w-full"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const next: Record<string, string> = {};
            for (const [key, v] of data)
              if (v)
                next[key] =
                  key === "from" || key === "to"
                    ? String(new Date(String(v)).getTime())
                    : String(v).trim();
            setFilters(next);
          }}
        >
          <NativeSelect name="environment" aria-label={t("mode")}>
            <NativeSelectOption value="">{t("mode")}</NativeSelectOption>
            {(["paper", "live"] as const).map((mode) => (
              <NativeSelectOption key={mode} value={mode}>
                {t(mode)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <NativeSelect
            name="strategyId"
            defaultValue={filters.strategyId}
            key={String(strategies.isSuccess)}
            aria-label={t("strategy")}
          >
            <NativeSelectOption value="">{t("strategy")}</NativeSelectOption>
            {strategies.data?.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {s.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {["account", "symbol"].map((key) => (
            <Input
              key={key}
              name={key}
              aria-label={key === "account" ? t("accounts") : d.field(key)}
              placeholder={key === "account" ? t("accounts") : d.field(key)}
            />
          ))}
          {(kind === "order" || kind === "order_event") && (
            <NativeSelect key={kind} name="status" aria-label={t("status")}>
              <NativeSelectOption value="">{t("status")}</NativeSelectOption>
              {statuses.map((s) => (
                <NativeSelectOption value={s} key={s}>
                  {d.tableValue("status", s)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          <Input
            type="datetime-local"
            name="from"
            aria-label={t("tradeFrom")}
          />
          <Input type="datetime-local" name="to" aria-label={t("tradeTo")} />
          <Button type="submit">{t("filterTrades")}</Button>
        </form>
        <TradingFeed
          kind={kind}
          filters={filters}
          key={kind + JSON.stringify(filters)}
        />
      </section>
    </Page>
  );
}
