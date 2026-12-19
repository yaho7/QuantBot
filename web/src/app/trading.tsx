import type { QualityGroup } from "../components/execution-quality";
import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Evidence, evidenceText } from "../components/evidence";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
} from "@/components/ui/empty";
import { TradeTimeline, BalanceBars } from "../components/trade-timeline";
import { Button, buttonVariants } from "@/components/ui/button";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RelatedRecords } from "../components/related-records";
import { resource } from "../shared/api";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { Link } from "../shared/page-links";
import {
  Badge,
  Choices,
  ErrorView,
  Loading,
  Modal,
  timestamp,
} from "../shared/ui";
import "../styles/trading.css";
import { Page } from "./App";

import { balances, PortfolioTotals, type TradingRow } from "./portfolio";
const ExecutionQuality = lazy(() => import("../components/execution-quality"));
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
export function RowDetail({
  row,
  close,
}: {
  row: TradingRow;
  close: () => void;
}) {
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
      <Evidence
        data={{ ...row.value, ...row.quality }}
        semantic={row.semantic}
      />
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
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
  if (!rows.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            {t(kind === "order" ? "noOrders" : "noEvents")}
          </EmptyTitle>
          {kind === "order" && (
            <EmptyDescription>{t("inspectHistory")}</EmptyDescription>
          )}
        </EmptyHeader>
      </Empty>
    );
  if (kind === "events")
    return (
      <>
        <TradeTimeline rows={rows} select={setSelected} />
        {selected && (
          <RowDetail row={selected} close={() => setSelected(undefined)} />
        )}
      </>
    );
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
                  {t("tradeOpen")}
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
                const value = evidenceText(d, k, v, row.semantic);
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
                    data-sign={
                      k.endsWith("pnl") && typeof v === "string"
                        ? v.startsWith("-")
                          ? "loss"
                          : "gain"
                        : undefined
                    }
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
    refetchInterval: view === "resources" ? 15000 : false,
  });
  if (result.error) return <ErrorView error={result.error} />;
  if (!result.data) return quiet ? null : <Loading />;
  const { rows, more } = result.data;
  if (quiet && !rows.length) return null;
  return (
    <section className="grid min-w-0 gap-3">
      {quiet && (
        <div className="flex items-center justify-between">
          <h2>{t("recentTrades")}</h2>
          <Link
            className={buttonVariants({ variant: "ghost", size: "sm" })}
            to="/orders?tab=fill"
          >
            {t("execution")} ↗
          </Link>
        </div>
      )}
      {["allocation", "strategy_position", "account_position"].includes(
        kind,
      ) && <BalanceBars rows={rows} kind={kind} />}
      {!quiet && !!result.data.quality?.length && (
        <Suspense fallback={<Loading />}>
          <ExecutionQuality groups={result.data.quality} />
        </Suspense>
      )}
      <TradeTable rows={rows} kind={kind} />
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
  const choices = Object.keys(holdings).map((k) => ({
    label: d.field(k),
    value: k,
  }));
  if (filters.strategyId)
    choices.push(
      { label: t("orders"), value: "order" },
      { label: t("fills"), value: "fill" },
    );
  return (
    <section className="grid min-w-0 gap-3">
      <Choices
        label={t("tradeMonitor")}
        options={choices}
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
    <Page title={t("accounts")}>
      <PortfolioTotals />
      {!!data?.accounts.length && (
        <>
          <div className="monitor-panel min-w-0 overflow-hidden">
            <Table className="trade-table account-table">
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
                            className="h-auto max-w-full justify-start px-1 text-left"
                            aria-pressed={key === focus}
                            onClick={() => setFocus(key === focus ? "" : key)}
                          >
                            <Badge
                              tone={a.environment === "live" ? "warning" : ""}
                            >
                              {t(a.environment)}
                            </Badge>
                            <span className="grid min-w-0 gap-0.5 whitespace-normal">
                              {d.value(row.value.display_name)}
                              <span className="text-xs font-normal text-muted-foreground">{a.accountId}</span>
                            </span>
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
                            className="h-auto max-w-full flex-col items-start gap-0.5 whitespace-normal px-0 text-left"
                            onClick={() => setSelected(row)}
                          >
                            {row.strategy}
                            {index === a.selected && (
                              <span className="text-xs font-normal text-muted-foreground">{t("tradePrimary")}</span>
                            )}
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
                            {evidenceText(d, k, row.value[k])}{" "}
                            {k === "equity" && d.value(row.value.currency)}
                          </TableCell>
                        ))}
                        <TableCell data-label={d.field("Observed at")} className="whitespace-normal">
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
      <h2>{t("tradeEvents")}</h2>
      <TradingFeed kind="events" filters={{ strategyId }} size={5} />
    </section>
  );
}
