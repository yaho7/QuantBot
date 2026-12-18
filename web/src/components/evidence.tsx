import { useDisplay } from "../shared/display";
import { decimalText, timestamp } from "../shared/ui";

const amounts = new Set([
  "cash",
  "equity",
  "buying_power",
  "average_cost",
  "allocated",
  "unrealized_pnl",
  "realized_pnl",
  "pnl",
  "daily_pnl",
  "market_value",
  "available_funds",
  "amount",
  "fees",
  "quantity",
  "price",
  "fill_price",
  "requested_quantity",
  "filled_quantity",
  "fill_quantity",
  "average_fill_price",
]);

export function evidenceText(
  d: ReturnType<typeof useDisplay>,
  key: string,
  value: unknown,
  semantic?: string,
) {
  if (key.endsWith("_at") && typeof value === "number") return timestamp(value);
  if (
    amounts.has(key) &&
    typeof value === "string" &&
    decimalText(value) !== "—"
  )
    return decimalText(value);
  if (semantic === "incident" && key === "status" && value === "open")
    return d.field("unresolved_incident");
  return d.tableValue(key, value);
}

// Agent data is text. Keep arbitrary nesting and large collections bounded.
export function Evidence({
  data,
  depth = 0,
  semantic,
}: {
  data: unknown;
  depth?: number;
  semantic?: string;
}) {
  const d = useDisplay();
  if (!data || typeof data !== "object" || depth >= 4)
    return <span className="break-all">{d.value(data)}</span>;
  const entries = Object.entries(data);
  if (!entries.length) return <>—</>;
  return (
    <dl className="grid min-w-0 gap-2 text-sm tabular-nums">
      {entries.slice(0, 100).map(([key, v]) =>
        v && typeof v === "object" ? (
          <div className="grid min-w-0 gap-2" key={key}>
            <dt className="break-all font-medium">
              {Array.isArray(data) ? Number(key) + 1 : d.field(key)}
            </dt>
            <dd className="min-w-0 border-l pl-3">
              <Evidence data={v} depth={depth + 1} />
            </dd>
          </div>
        ) : (
          <div
            key={key}
            className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2"
          >
            <dt className="wrap-anywhere text-muted-foreground">
              {d.field(key)}
            </dt>
            <dd className="wrap-anywhere">
              {evidenceText(d, key, v, semantic)}
            </dd>
          </div>
        ),
      )}
      {entries.length > 100 && (
        <div>
          <dt>…</dt>
          <dd className="break-all">{JSON.stringify(entries.slice(100))}</dd>
        </div>
      )}
    </dl>
  );
}
