import { Scatter, ScatterChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip } from "./ui/chart";
import { useDisplay } from "../shared/display";
import { timestamp } from "../shared/ui";
import type { TradingRow } from "../app/portfolio";

// A categorical event plot, independent of prices and instrument denominations.
export default function ExecutionMarkers({ rows }: { rows: TradingRow[] }) {
  const d = useDisplay();
  const kinds = ["signal", "decision", "buy", "sell", "incident"];
  const labels = [
    d.kind("signal"),
    d.field("decision"),
    d.tableValue("side", "buy"),
    d.tableValue("side", "sell"),
    d.field("incident"),
  ];
  const data = rows.flatMap((row) => {
    const lane = kinds.indexOf(
      row.semantic === "fill" ? String(row.value.side) : row.semantic,
    );
    return lane < 0 || !row.occurredAt
      ? []
      : [{ at: row.occurredAt, lane, row }];
  });
  if (data.length < 2) return null;
  const date = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return (
    <ChartContainer
      className="h-36 w-full"
      config={{ lane: { color: "var(--chart-1)" } }}
    >
      <ScatterChart margin={{ top: 8, right: 15, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="at"
          type="number"
          domain={["dataMin", "dataMax"]}
          padding={{ left: 8, right: 8 }}
          tickFormatter={(v) => date.format(v)}
          minTickGap={42}
          tickLine={false}
        />
        <YAxis
          type="number"
          dataKey="lane"
          width="auto"
          interval={0}
          ticks={[0, 1, 2, 3, 4]}
          domain={[-0.4, 4.4]}
          tickLine={false}
          axisLine={false}
          tickFormatter={(v) => labels[v] ?? ""}
        />
        <ChartTooltip
          isAnimationActive={false}
          content={({ payload }) => {
            const p = payload?.[0]?.payload;
            if (!p) return null;
            const r = p.row as TradingRow;
            return (
              <div className="max-w-64 rounded-xl border bg-popover p-2 text-popover-foreground shadow-sm">
                {timestamp(p.at)} · {labels[p.lane]}
                <p className="wrap-anywhere">
                  {r.strategy} · {d.value(r.value.symbol ?? r.value.code)}{" "}
                  {d.value(r.value.fill_price ?? r.value.decision ?? "")}
                </p>
              </div>
            );
          }}
        />
        <Scatter
          data={data}
          isAnimationActive={false}
          shape={({ cx, cy, payload }) => (
            <circle
              cx={cx}
              cy={cy}
              r={4}
              fill={
                payload.lane === 4
                  ? "var(--warning)"
                  : payload.lane === 2
                    ? "var(--success)"
                    : payload.lane === 3
                      ? "var(--destructive)"
                      : "var(--muted-foreground)"
              }
            />
          )}
        />
      </ScatterChart>
    </ChartContainer>
  );
}
