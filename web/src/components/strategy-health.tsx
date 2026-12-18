import { useQuery } from "@tanstack/react-query";
import {
  resource,
  type CapabilityCatalog,
  type CapabilityRecord,
} from "../shared/api";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { Badge, ErrorView, timestamp } from "../shared/ui";
const overview = new Set([
  "market_connection",
  "broker_connection",
  "execution_state",
  "market_age",
  "loop_ms",
  "scan_frequency",
  "risk",
  "decision_backlog",
  "account_sync_age",
]);
export function StrategyHealth({
  strategyId,
  catalog,
}: {
  strategyId: string;
  catalog: CapabilityCatalog;
}) {
  const { t } = useLanguage();
  const d = useDisplay();
  const entries = catalog.capabilities.filter(
    (c) =>
      c.trading &&
      ["state", "metric"].includes(c.kind) &&
      overview.has(c.trading.semantic),
  );
  const { data, error } = useQuery({
    ...resource<CapabilityRecord[]>(
      "/strategies/" + strategyId + "/capability-data",
    ),
    enabled: entries.some((c) => c.kind === "metric"),
  });
  if (error) return <ErrorView error={error} />;
  return (
    <>
      {entries.map((c) => {
        const sample = data?.find(
          (r) =>
            r.capabilityId === c.id &&
            r.revision >= c.sinceRevision &&
            r.revision <= catalog.revision,
        );
        const latest =
          sample && (!c.actual || sample.observedAt >= c.actual.observedAt)
            ? sample
            : c.actual;
        const stale =
          latest &&
          (latest === c.actual
            ? c.stale
            : c.stale_after_seconds &&
              Date.now() - latest.observedAt >= c.stale_after_seconds * 1000);
        const value = latest?.value;
        return (
          <div key={c.id}>
            <dt className="wrap-anywhere">{c.title}</dt>
            <dd
              className="wrap-anywhere"
              title={latest ? timestamp(latest.observedAt) : undefined}
            >
              {stale ? <Badge tone="warning">{t("staleData")}</Badge> : null}
              <span
                className={
                  value === "stale" || value === "disconnected" ? "warning" : ""
                }
              >
                {d.tableValue(c.trading!.semantic, value)}{" "}
                {value != null && c.unit}
              </span>
            </dd>
          </div>
        );
      })}
    </>
  );
}
