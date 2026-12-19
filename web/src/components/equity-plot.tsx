import { memo, useId } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip } from "./ui/chart";
import { decimalText, timestamp } from "../shared/ui";
type Point = {
  at: number;
  equity: string;
  change: string;
  drawdownPct?: string;
};
export default memo(function EquityPlot({
  points,
  step,
  metric,
  label,
}: {
  points: Point[];
  step: number;
  metric: Exclude<keyof Point, "at">;
  label: string;
}) {
  const gradient = useId();
  const data: { at: number; exact?: string; y: number | null }[] = [];
  for (const p of points) {
    const prev = data.at(-1);
    if (prev && p.at - prev.at > step)
      data.push({ at: prev.at + step, y: null });
    const exact = p[metric];
    data.push({ at: p.at, exact, y: exact == null ? null : Number(exact) });
  }
  const axisDate = new Intl.DateTimeFormat(
    undefined,
    step >= 3600000
      ? { month: "numeric", day: "numeric", hour: "2-digit", hour12: false }
      : { hour: "2-digit", minute: "2-digit", hour12: false },
  );
  const color =
    metric === "drawdownPct"
      ? "var(--destructive)"
      : "var(--theme-chart,var(--chart-1))";
  return (
    <ChartContainer config={{ y: { label, color } }} className="h-44 w-full">
      <AreaChart data={data} margin={{ top: 10, left: 6, right: 8 }}>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".18" />
            <stop offset="100%" stopColor={color} stopOpacity=".015" />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="at"
          type="number"
          domain={["dataMin", "dataMax"]}
          tickLine={false}
          axisLine={false}
          tickFormatter={(x) => axisDate.format(x)}
          minTickGap={36}
        />
        <YAxis
          domain={["auto", "auto"]}
          tickLine={false}
          axisLine={false}
          orientation="right"
          width="auto"
          tickCount={5}
        />
        <ChartTooltip
          isAnimationActive={false}
          content={({ payload }) => {
            const p = payload?.[0]?.payload;
            return p ? (
              <div className="grid gap-1 rounded-xl border bg-popover p-2 text-sm text-popover-foreground shadow-sm">
                <time>{timestamp(p.at)}</time>
                <strong>
                  {label} · {decimalText(p.exact)}
                </strong>
              </div>
            ) : null;
          }}
        />
        <Area
          type="linear"
          dataKey="y"
          baseValue="dataMin"
          stroke={color}
          strokeWidth={2}
          fill={`url(#${gradient})`}
          isAnimationActive={false}
          dot={
            data.length < 4 || data.some((p) => p.y === null) ? { r: 2 } : false
          }
        />
      </AreaChart>
    </ChartContainer>
  );
});
