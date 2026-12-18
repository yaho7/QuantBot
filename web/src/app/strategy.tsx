import { lazy, Suspense, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Link } from "../shared/page-links";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  resource,
  layoutResource,
  type CapabilityCatalog,
  type Datum,
  type Strategy,
  type Series,
  type Point,
} from "../shared/api";
import { useLanguage } from "../shared/i18n";
import { useDisplay } from "../shared/display";
import {
  Badge,
  Choices,
  decimalText,
  ErrorView,
  Loading,
  timestamp,
} from "../shared/ui";
const Chart = lazy(() => import("../components/chart"));
const WidgetBoard = lazy(() => import("../components/widget-board"));
import { Page } from "./App";
import { ControlPanel } from "./control";
import { ActivityPage } from "./activity";
import { StrategyHealth } from "../components/strategy-health";
import { StrategyTrading } from "./trading";
import { StrategyPerformance } from "../components/host-performance";
import { RelatedRecords } from "../components/related-records";

export function useTelemetryValues(id: string) {
  const query = useQuery(resource<Datum[]>("/strategies/" + id + "/telemetry"));
  const records = query.data ?? [];
  return {
    query,
    records,
    equity: records.find((r) => r.kind === "equity"),
    performance: records.find((r) => r.kind === "performance"),
  };
}
export function StrategyDetail() {
  const { id = "" } = useParams();
  const query = useQuery(resource<Strategy>("/strategies/" + id));
  const { t } = useLanguage();
  const display = useDisplay();
  const [panel, setPanel] = useState<"trading" | "events" | "activity" | "hosts">("trading");
  const catalog = useQuery({
    ...resource<CapabilityCatalog>("/strategies/" + id + "/capabilities"),
    refetchInterval: 5000,
  });
  const layout = useQuery(layoutResource(id));
  // Only controls actually visible in the board should be excluded from quick controls.
  // Hidden capabilities must never silently disappear from the strategy page.
  const visibleControlIds = layout.data?.revision
    ? layout.data.widgets.filter((widget) => !widget.hidden).map((widget) => widget.controlId)
    : (catalog.data?.capabilities ?? [])
        .filter((capability) => capability.presentation?.suggested && capability.presentation.surface?.includes("strategy"))
        .map((capability) => capability.id);
  const widgetControls = new Set(visibleControlIds.filter((id): id is string => !!id));
  const { health } = catalog.data ?? {};
  const healthIssues = health?.issues.map(
    (issue) =>
      catalog.data?.capabilities.find((entry) => entry.id === issue)?.title ??
      issue,
  );
  const {
    query: telemetry,
    records,
    equity,
    performance,
  } = useTelemetryValues(id);
  if (query.isPending) return <Loading />;
  if (query.error)
    return <ErrorView error={query.error} retry={() => void query.refetch()} />;
  const strategy = query.data;
  const accounts = records
    .filter((r) => r.kind === "portfolio")
    .flatMap((row) => (row.data.accounts ?? []) as Record<string, unknown>[]);
  const positions = records
    .filter((r) => r.kind === "position")
    .flatMap((row) => (row.data.positions ?? []) as Record<string, unknown>[]);
  const orders = records
    .filter((r) => r.kind === "order")
    .map((row) => row.data);
  const reportedRuntime = records.find((row) => row.kind === "status")?.data
    .startedAt;
  const runtime =
    typeof reportedRuntime === "number"
      ? reportedRuntime / 1000
      : strategy.instances?.find(
          (instance) => instance.instanceId === strategy.executorInstance,
        )?.startedAt;
  return (
    <Page
      title={strategy.name}
      actions={<a className={buttonVariants({ variant: "outline" })} href="#strategy-controls">{t("controls")}</a>}
    >
      <div className="strategy-intro">
        <section className="portfolio-hero surface" aria-labelledby="strategy-equity">
          <div className="portfolio-amount">
            <h2 id="strategy-equity" className="text-lg font-medium">{t("equity")}</h2>
            <strong>{decimalText(equity?.data.value)} <small>{display.value(equity?.data.currency ?? "")}</small></strong>
            <div className="portfolio-secondary">
              {equity && performance?.data.accountId === equity.data.accountId &&
                performance?.data.currency === equity.data.currency && typeof performance?.data.dailyPnl === "string" && (
                  <span className={performance.data.dailyPnl.startsWith("-") ? "danger" : "success"}>
                    {t("dailyPnl")} {decimalText(performance.data.dailyPnl)}
                  </span>
                )}
              {equity?.data.drawdown != null && (
                <span className="muted">{t("drawdown")} {decimalText(equity.data.drawdown)}</span>
              )}
            </div>
          </div>
          <History strategyId={id} embedded featured />
        </section>
        <Card role="region" aria-labelledby="strategy-runtime" className="min-w-0">
          <CardHeader><h2 id="strategy-runtime" className="text-lg font-medium">{t("strategyStatus")}</h2></CardHeader>
          <CardContent>
            <dl className="strategy-runtime">
              <div>
                <dt>{t("status")}</dt>
                <dd><Badge tone={strategy.online ? "success" : ""}>{t(strategy.online ? "online" : "offline")}</Badge></dd>
              </div>
              <div>
                <dt>{t("mode")}</dt>
                <dd><Badge tone={strategy.mode === "live" ? "warning" : ""}>{t(strategy.mode)}</Badge></dd>
              </div>
              {strategy.group && <div><dt>{t("group")}</dt><dd>{strategy.group}</dd></div>}
              <div><dt>{t("lastSeen")}</dt><dd>{timestamp(strategy.lastSeen, true)}</dd></div>
              {runtime && (
                <div>
                  <dt>{t("uptime")}</dt>
                  <dd>{display.unit(Math.max(0, Math.floor((Date.now() / 1000 - runtime) / 60)), "minute")}</dd>
                </div>
              )}
              {strategy.online && health && health.status !== "healthy" &&
                catalog.data?.capabilities.some((entry) => entry.kind === "state" && entry.group === "health") && (
                  <div>
                    <dt>{t("health")}</dt>
                    <dd>
                      <span role="status">
                        <span className="sr-only">{t("health")} </span>
                        <Badge tone="warning">{t(health.status)}</Badge>
                      </span>
                      {!!healthIssues?.length && <span>{healthIssues.join(", ")}</span>}
                    </dd>
                  </div>
                )}
            {catalog.data && <StrategyHealth strategyId={id} catalog={catalog.data} />}
            </dl>
          </CardContent>
        </Card>
      </div>
      <section className="section qb-quick-controls" id="strategy-controls">
        <div className="section-heading"><h2>{t("controls")}</h2></div>
        {layout.isSuccess && catalog.isSuccess && (
          <ControlPanel strategyId={id} exclude={widgetControls} />
        )}
        {(layout.error || catalog.error) && (
          <ErrorView error={(layout.error || catalog.error)!} />
        )}
      </section>
      {catalog.data?.capabilities.some(c => c.trading) && <StrategyTrading strategyId={id} />}
      <Suspense fallback={<Loading />}>
        <WidgetBoard key={id} strategyId={id} />
      </Suspense>
      <section className="section portfolio-records">
        <Choices label={t("strategyPanels")} value={panel} select={setPanel}
          options={((["trading", "events", "activity", "hosts"]) as const).map(value => ({ value, label: t(value) }))} />
        <div className="panel-enter" key={panel}>
          {panel === "trading" ? (
            <>
              {telemetry.isPending ? <Loading /> : telemetry.error ? <ErrorView error={telemetry.error} /> :
               !accounts.length && !positions.length && !orders.length ? <p className="empty-inline">{t("noEvents")}</p> : <>
                {!!accounts.length && <DataTable title={t("accountDetails")} rows={accounts} fields="standard" />}
                {(!!positions.length || !!orders.length) && <div className="portfolio-record-grid">
                  {!!positions.length && <DataTable title={t("positions")} rows={positions} fields="standard" />}
                  {!!orders.length && <DataTable title={t("orders")} rows={orders} fields="standard" />}
                </div>}
              </>}
            </>
          ) : panel === "events" ? <RecordFeed id={id} /> :
            panel === "hosts" ? <StrategyPerformance strategyId={id} /> : <ActivityPage strategyId={id} />}
        </div>
      </section>
    </Page>
  );
}
export function AllControls() {
  const { t } = useLanguage();
  const query = useQuery(resource<Strategy[]>("/strategies"));
  return (
    <Page title={t("controls")}>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorView error={query.error} />
      ) : (
        query.data.map((strategy) => (
          <section className="section" key={strategy.id}>
            <div className="section-heading">
              <h2>
                <Link to={"/strategies/" + strategy.id}>{strategy.name}</Link>
              </h2>
              <Badge>{t(strategy.online ? "online" : "offline")}</Badge>
            </div>
            <ControlPanel strategyId={strategy.id} />
          </section>
        ))
      )}
      {!query.data?.length && <p className="empty-inline">{t("empty")}</p>}
    </Page>
  );
}
export function History({
  strategyId,
  embedded = false,
  featured = false,
  rangeBeforePlot = false,
  seriesKind,
  seriesKey,
  instanceId,
}: {
  strategyId: string;
  embedded?: boolean;
  featured?: boolean;
  rangeBeforePlot?: boolean;
  seriesKind?: string;
  seriesKey?: string;
  instanceId?: string;
}) {
  const query = useQuery(
    resource<{ series: Series[] }>("/strategies/" + strategyId + "/series"),
  );
  const [selected, setSelected] = useState("");
  const [range, setRange] = useState(24);
  const { t } = useLanguage();
  const display = useDisplay();
  const options = (query.data?.series ?? []).filter((item) =>
    (!seriesKind || item.kind === seriesKind) &&
    (!seriesKey || item.series === seriesKey) &&
    (!instanceId || item.instanceId === instanceId),
  );
  const keyFor = (item: Series) => JSON.stringify([item.kind, item.series, item.instanceId]);
  const series = options.find((item) => keyFor(item) === selected) ??
    options.find((item) => item.kind === "equity") ?? options[0];
  const seriesIdentity = series ? keyFor(series) : "";
  const rangeEnd = Math.ceil((series?.observedAt || query.dataUpdatedAt || Date.now()) / 60_000) * 60_000 + 1;
  const periods = [1, 24, 168, 720];
  const periodLabel = (hours: number) =>
    hours < 168 ? display.unit(hours, "hour") : display.unit(hours / 24, "day");
  const path =
    "/strategies/" +
    strategyId +
    "/history?" +
    new URLSearchParams({
      instanceId: series?.instanceId ?? "",
      kind: series?.kind ?? "",
      series: series?.series ?? "",
      from: String(rangeEnd - range * 3600000),
      to: String(rangeEnd),
      points: "500",
    });
  const history = useQuery({
    ...resource<{ resolutionMs: number; points: Point[] }>(path),
    enabled: !!series,
  });
  const periodsControl = featured && (
    <Choices label={t("choosePeriod")} value={String(range)} size="sm"
      options={periods.map(period => ({ value: String(period), label: periodLabel(period) }))}
      select={period => setRange(Number(period))} />
  );
  const failure = query.error || history.error;
  const plot = failure ? (
    <ErrorView error={failure} />
  ) : query.isPending || (series && history.isPending) ? (
    <Loading />
  ) : history.data?.points.length ? (
    <Suspense fallback={<Loading />}>
      <Chart
        key={seriesIdentity}
        points={history.data.points}
        candle={series?.kind === "ohlcv"}
        featured={featured}
      />
    </Suspense>
  ) : (
    <p className="empty-inline chart-empty">{t("missing")}</p>
  );
  return (
    <div className={(embedded ? "" : "surface ") + "chart-card" + (featured ? " portfolio-chart" : "")}>
      <div className="filter-bar">
        {(!seriesKind || options.length > 1) && <select
          aria-label={t("series")}
          value={seriesIdentity}
          onChange={(e) => setSelected(e.target.value)}
        >
          {options.map((s) => (
            <option value={keyFor(s)} key={keyFor(s)}>
              {[display.kind(s.kind), display.series(s.kind, s.series), s.instanceId].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>}
        {!featured && <select
          aria-label={t("timeRange")}
          value={range}
          onChange={(e) => setRange(Number(e.target.value))}
        >
          {periods.map((period) => <option value={period} key={period}>{periodLabel(period)}</option>)}
        </select>}
      </div>
      {rangeBeforePlot && periodsControl}
      {rangeBeforePlot ? <div className="overview-plot-stage grid content-center">{plot}</div> : plot}
      {!rangeBeforePlot && periodsControl}
      {history.data && history.data.resolutionMs > 0 && (
        <small className="muted">
          {display.unit(history.data.resolutionMs / 60000, "minute")} · {t("samples")} {history.data.points.length}
        </small>
      )}
    </div>
  );
}
export function DataTable({
  title,
  rows,
  fields,
  maxColumns = 10,
  renderCell,
}: {
  title: string;
  rows: Record<string, unknown>[];
  fields?: "standard" | "annotations";
  maxColumns?: number;
  renderCell?: (key: string, value: unknown) => ReactNode;
}) {
  const { t } = useLanguage();
  const display = useDisplay();
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(
    0,
    maxColumns,
  );
  return (
    <section className="data-section">
      {title && <h2>{title}</h2>}
      <div className="surface table-scroll">
        {rows.length ? (
          <table>
            <thead>
              <tr>
                {keys.map((key) => (
                  <th key={key}>
                    {fields === "standard" || (fields === "annotations" && ["Observed at", "Resource ID", "Related IDs"].includes(key))
                      ? display.field(key)
                      : key}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {keys.map((key) => (
                    <td key={key}>
                      {renderCell?.(key, row[key]) ??
                        (fields === "standard" ? display.tableValue(key, row[key]) : display.value(row[key]))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="empty-inline">{t("missing")}</p>
        )}
      </div>
    </section>
  );
}
function RecordFeed({ id }: { id: string }) {
  const [kind, setKind] = useState("log");
  const { t } = useLanguage();
  const display = useDisplay();
  const query = useQuery(
    resource<Datum[]>("/strategies/" + id + "/records?kind=" + kind),
  );
  return (
    <>
      <div className="segmented">
        {["log", "fill", "signal", "risk", "alert"].map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {display.kind(k)}
          </button>
        ))}
      </div>
      <div className="surface">
        {query.isPending ? (
          <Loading />
        ) : query.error ? (
          <ErrorView error={query.error} />
        ) : query.data.length ? (
          query.data.map((row) => (
            <div className="event-line" key={row.id}>
              <time>{timestamp(row.observedAt)}</time>
              <span>
                {typeof row.data.message === "string" && row.data.message
                  ? row.data.message
                  : Object.entries(row.data)
                      .map(([key, value]) => display.field(key) + "：" + display.tableValue(key, value))
                      .join(" · ")}
                <RelatedRecords
                  strategyId={id}
                  associations={row.associations}
                />
              </span>
            </div>
          ))
        ) : (
          <p className="empty-inline">{t("noEvents")}</p>
        )}
      </div>
    </>
  );
}
