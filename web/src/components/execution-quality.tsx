import { useState } from "react";
import { Bar, BarChart, XAxis, YAxis, Cell } from "recharts";
import { ChartContainer, ChartTooltip } from "./ui/chart";
import { NativeSelect, NativeSelectOption } from "./ui/native-select";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { decimalText } from "../shared/ui";

export type QualityGroup = {
  strategy: string;
  account: string;
  environment: "live" | "paper";
  instrument: string;
  currency: string;
  reference: string;
  measures: Record<
    string,
    {
      count: number;
      mean: string;
      median: string;
      p90: string;
      p95: string;
      p99: string;
      values: string[];
    }
  >;
};

export default function ExecutionQuality({
  groups,
}: {
  groups: QualityGroup[];
}) {
  const { lang, t } = useLanguage();
  const d = useDisplay();
  const [group, setGroup] = useState(0);
  const [measure, setMeasure] = useState("bps");
  const active = groups[group] ?? groups[0]!;
  const keys = Object.keys(active.measures);
  const metric = keys.includes(measure) ? measure : keys[0]!;
  const stats = active.measures[metric]!;
  const points = stats.values.map((exact, i) => ({
    exact,
    x: i + 1,
    y: Number(exact),
  }));
  const zh = lang === "zh";
  return (
    <section className="monitor-panel grid min-w-0 gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2>{d.field("execution_quality")}</h2>
        <NativeSelect
          className="max-w-full"
          aria-label={d.field("reference_type")}
          value={groups[group] ? group : 0}
          onChange={(e) => setGroup(Number(e.target.value))}
        >
          {groups.map((g, i) => (
            <NativeSelectOption key={i} value={i}>
              {[
                t(g.environment),
                g.account,
                g.strategy,
                g.instrument,
                g.currency,
                g.reference,
              ]
                .filter(Boolean)
                .join(" · ")}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label={t("metricLabel")}
          value={metric}
          onChange={(e) => setMeasure(e.target.value)}
        >
          {keys.map((key) => (
            <NativeSelectOption key={key} value={key}>
              {d.field(key)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <dl className="grid grid-cols-3 gap-3 tabular-nums md:grid-cols-6">
        {(["count", "mean", "median", "p90", "p95", "p99"] as const).map(
          (key) => (
            <div key={key}>
              <dt className="text-xs text-muted-foreground">
                {key.startsWith("p") ? key.toUpperCase() : d.field(key)}
              </dt>
              <dd className="break-all text-base font-medium">
                {decimalText(String(stats[key]))}
              </dd>
            </div>
          ),
        )}
      </dl>
      {points.length > 1 && (
        <ChartContainer
          config={{ y: { label: d.field(metric), color: "var(--chart-1)" } }}
          className="h-36 w-full"
        >
          <BarChart data={points}>
            <XAxis dataKey="x" tickLine={false} />
            <YAxis width={62} />
            <ChartTooltip
              content={({ payload }) =>
                payload?.length ? (
                  <span className="rounded-xl border bg-card p-2">
                    {d.field(metric)} ·{" "}
                    {decimalText(payload[0]?.payload?.exact)}
                  </span>
                ) : null
              }
            />
            <Bar dataKey="y" isAnimationActive={false} fill="var(--color-y)">
              {points.map((p) => (
                <Cell
                  key={p.x}
                  fill={
                    metric === "bps" && p.y > 0
                      ? "var(--warning)"
                      : "var(--color-y)"
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ChartContainer>
      )}
      <p className="text-xs text-muted-foreground">
        {zh
          ? "仅统计本页有效样本，按数值升序排列。正滑点表示不利成交。"
          : "Valid observations on this page, sorted by value. Positive slippage is adverse."}
      </p>
    </section>
  );
}
