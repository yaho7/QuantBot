import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { resource } from "../shared/api";
import { useLanguage } from "../shared/i18n";
import { useDisplay } from "../shared/display";
import { Badge, Choices, decimalText, ErrorView, Loading } from "../shared/ui";
import { Link } from "../shared/page-links";
const EquityPlot = lazy(() => import("../components/equity-plot"));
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
    cash?: string;
    buyingPower?: string;
    cohort: string;
    count: number;
  }[];
  excluded: number;
};
export const balances = {
  ...resource<Portfolio>("/trading/accounts"),
  refetchInterval: 10000,
};
type Group = Portfolio["totals"][number];
const groupKey = (g: Group) => g.environment + g.currency;
export function PortfolioTotals({ chart = false }: { chart?: boolean }) {
  const { t } = useLanguage();
  const d = useDisplay();
  const query = useQuery(balances);
  const [key, choose] = useState("");
  if (query.error) return <ErrorView error={query.error} />;
  if (!query.data) return <Loading />;
  const { totals, excluded, accounts } = query.data;
  if (!accounts.length) return <p className="empty-inline">{t("missing")}</p>;
  const selected = totals.find((g) => groupKey(g) === key) ?? totals[0];
  return (
    <div className="grid min-w-0 gap-3">
      {chart && totals.length > 1 && (
        <NativeSelect
          aria-label={t("accounts")}
          value={selected && groupKey(selected)}
          onChange={(e) => choose(e.target.value)}
        >
          {totals.map((g) => (
            <NativeSelectOption key={groupKey(g)} value={groupKey(g)}>
              {t(g.environment)} · {g.currency} · {decimalText(g.equity)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      {(chart && selected ? [selected] : totals).map((g) => (
        <Card
          key={groupKey(g)}
          role="region"
          aria-label={t("accountTotal")}
          className={
            chart
              ? "grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(15rem,1fr)_minmax(0,2.4fr)]"
              : "min-w-0"
          }
        >
          <CardHeader className="flex min-w-0 flex-col gap-4">
            <CardTitle className="flex items-center gap-2">
              {t("accountTotal")}{" "}
              <Badge tone={g.environment === "live" ? "warning" : "neutral"}>
                {t(g.environment)}
              </Badge>
            </CardTitle>
            <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
              <strong className="break-all text-3xl font-semibold tracking-tight">
                {decimalText(g.equity)}
              </strong>
              <span className="text-muted-foreground">{g.currency}</span>
            </div>
            <dl
              className={
                chart
                  ? "grid w-full grid-cols-2 gap-3 text-sm tabular-nums lg:grid-cols-1"
                  : "grid w-full grid-cols-2 gap-3 text-sm tabular-nums sm:grid-cols-4"
              }
            >
              {(
                [
                  [t("dailyPnl"), g.dailyPnl],
                  [d.field("cash"), g.cash],
                  [d.field("buying_power"), g.buyingPower],
                  [t("accountCount"), String(g.count)],
                ] as const
              ).map(([label, value], i) => (
                <div
                  key={label}
                  className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd
                    className="break-all font-medium"
                    data-sign={
                      i === 0 && value
                        ? value.startsWith("-")
                          ? "loss"
                          : "gain"
                        : undefined
                    }
                  >
                    {decimalText(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </CardHeader>
          {chart && (
            <CardContent className="min-w-0">
              <Curve group={g} />
            </CardContent>
          )}
        </Card>
      ))}
      {!!excluded && (
        <Link to="/accounts" className="text-sm text-(--warning)">
          {excluded} {t("excludedAccounts")}
        </Link>
      )}
    </div>
  );
}

function Curve({ group }: { group: Group }) {
  const { t } = useLanguage();
  const d = useDisplay();
  const [hours, setHours] = useState("1");
  const [metric, setMetric] = useState<"equity" | "change" | "drawdownPct">(
    "equity",
  );
  const params = new URLSearchParams({
    environment: group.environment,
    currency: group.currency,
    hours,
  });
  const path = "/trading/curve?" + params;
  const query = useQuery({
    ...resource<{
      points: {
        at: number;
        equity: string;
        change: string;
        drawdownPct?: string;
      }[];
      resolutionMs: number;
      cohort: string;
    }>(path),
    queryKey: [path, group.cohort],
    refetchInterval: 30000,
  });
  const labels = {
    equity: t("equity"),
    change: t("equityChange"),
    drawdownPct: t("drawdownPct"),
  };
  const curve = query.data;
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Choices
          size="sm"
          label={t("metricLabel")}
          options={(["equity", "change", "drawdownPct"] as const).map(
            (value) => ({ value, label: labels[value] }),
          )}
          value={metric}
          select={setMetric}
        />
        <Choices
          size="sm"
          label={t("choosePeriod")}
          options={[1, 24, 168, 720].map((n) => ({
            value: String(n),
            label: n < 168 ? d.unit(n, "hour") : d.unit(n / 24, "day"),
          }))}
          value={hours}
          select={setHours}
        />
      </div>
      <div className="grid min-h-44 min-w-0 items-center">
        {query.error ? (
          <ErrorView error={query.error} />
        ) : !curve || curve.cohort !== group.cohort ? (
          <Loading />
        ) : !curve.points.some((p) => p[metric] != null) ? (
          <p className="empty-inline">{t("noCommonCloses")}</p>
        ) : (
          <Suspense fallback={<Loading />}>
            <EquityPlot
              points={curve.points}
              step={curve.resolutionMs}
              label={labels[metric]}
              metric={metric}
            />
          </Suspense>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {curve && d.unit(curve.resolutionMs / 60000, "minute")} ·{" "}
        {t("groupBasis")}
      </p>
    </div>
  );
}
