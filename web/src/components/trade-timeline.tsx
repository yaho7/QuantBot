import { lazy, Suspense } from "react";
import {
  RiAlarmWarningLine,
  RiArrowRightDownLine,
  RiArrowRightUpLine,
  RiFileList3Line,
  RiPulseLine,
} from "@remixicon/react";
import { Button } from "./ui/button";
import type { TradingRow } from "../app/portfolio";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { Badge, decimalText, timestamp } from "../shared/ui";
import { evidenceText } from "./evidence";
const Markers = lazy(() => import("./execution-markers"));
export function TradeTimeline({
  rows,
  select,
}: {
  rows: TradingRow[];
  select: (row: TradingRow) => void;
}) {
  const d = useDisplay();
  const { t } = useLanguage();
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-xs text-muted-foreground">{t("recordBasis")}</p>
      {rows.length > 5 && (
        <Suspense fallback={null}>
          <Markers rows={rows} />
        </Suspense>
      )}
      <ol className="monitor-panel min-w-0 divide-y">
        {rows.map((row) => {
          const v = row.value;
          const fill = row.semantic === "fill";
          const Icon = fill
            ? v.side === "buy"
              ? RiArrowRightUpLine
              : RiArrowRightDownLine
            : row.semantic === "incident"
              ? RiAlarmWarningLine
              : row.semantic === "signal"
                ? RiPulseLine
                : RiFileList3Line;
          const keys = fill
            ? [
                "side",
                "fill_quantity",
                "fill_price",
                "currency",
                "quantity_type",
              ]
            : row.semantic === "cash_flow"
              ? ["amount", "currency"]
              : ["decision", "side", "status", "code", "filled_quantity"];
          return (
            <li
              key={[row.strategyId, row.semantic, row.id].join(":")}
              className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 p-3 sm:p-4"
            >
              <Icon
                className="mt-1 size-5"
                aria-hidden
                data-sign={
                  row.semantic === "incident" && v.status === "open"
                    ? "loss"
                    : undefined
                }
              />
              <div className="grid min-w-0 gap-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <strong>{d.field(d.kind(row.semantic))}</strong>
                  <span className="break-all font-medium">
                    {d.value(v.symbol ?? v.instrument_id ?? "")}
                  </span>
                  {keys
                    .filter((k) => v[k] != null)
                    .map((k) => (
                      <span className="wrap-anywhere tabular-nums" key={k}>
                        {k === "fill_price"
                          ? "@ "
                          : k === "filled_quantity"
                            ? d.field(k) + " "
                            : ""}
                        {evidenceText(d, k, v[k], row.semantic)}
                      </span>
                    ))}
                </div>
                {!!v.reason && (
                  <p className="wrap-anywhere text-sm">{String(v.reason)}</p>
                )}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <time>{timestamp(row.occurredAt ?? row.observedAt)}</time>
                  <Badge tone={row.environment === "live" ? "warning" : ""}>
                    {t(row.environment)}
                  </Badge>
                  <span className="wrap-anywhere">{row.strategy}</span>
                  <span className="wrap-anywhere">
                    {row.associations.account_id}
                  </span>
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => select(row)}>
                {t("tradeOpen")}
              </Button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
export function BalanceBars({
  rows,
  kind,
}: {
  rows: TradingRow[];
  kind: string;
}) {
  const { t } = useLanguage();
  const d = useDisplay();
  const field = kind === "allocation" ? "allocated" : "market_value";
  const byCurrency = new Map<
    string,
    { label: string; amount: string; value: number }[]
  >();
  for (const row of rows) {
    const { currency, symbol, instrument_id } = row.value;
    const amount = row.value[field];
    if (row.stale || typeof currency !== "string" || typeof amount !== "string")
      continue;
    const key = [
      t(row.environment),
      row.associations.account_id,
      currency,
    ].join(" · ");
    const series = byCurrency.get(key) ?? [];
    series.push({
      label: [row.strategy, symbol ?? instrument_id]
        .filter(Boolean)
        .join(" · "),
      amount,
      value: Math.abs(Number(amount)),
    });
    byCurrency.set(key, series);
  }
  if (!byCurrency.size) return null;
  return (
    <section className="grid min-w-0 gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3">
        <strong>{d.field(field)}</strong>
        <small className="text-muted-foreground">{t("visibleAmounts")}</small>
      </div>
      <div className="grid min-w-0 gap-4 md:grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        {[...byCurrency].map(([key, series]) => {
          const max = Math.max(...series.map((s) => s.value));
          return (
            <div key={key} className="grid min-w-0 content-start gap-2">
              <span className="wrap-anywhere text-xs text-muted-foreground">
                {key}
              </span>
              {series.map((s, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] items-center gap-3"
                >
                  <span className="truncate" title={s.label}>
                    {s.label}
                  </span>
                  <div className="h-2 bg-muted" aria-hidden>
                    <div
                      className="h-full bg-primary"
                      style={{ width: (max ? (100 * s.value) / max : 0) + "%" }}
                    />
                  </div>
                  <span className="break-all text-right tabular-nums">
                    {decimalText(s.amount)}
                  </span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
