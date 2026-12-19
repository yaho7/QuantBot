import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { resource, type Command, type Datum } from "../shared/api";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { Badge, ErrorView, Loading, Modal, timestamp } from "../shared/ui";
import { type TradingRow } from "../app/portfolio";
import { RowDetail } from "../app/trading";
import { Evidence, evidenceText } from "./evidence";
import { RelatedRecords } from "./related-records";

type Entry = {
  at: number;
  id: string;
  kind: string;
  label: string;
  strategy?: string;
  record?: Datum;
  trade?: TradingRow;
  command?: string;
  audit?: unknown;
};
type Audit = {
  id: number;
  at: number;
  action: string;
  actor: string;
  details: unknown;
  strategyId?: string;
};

export function RecentActivity({
  commands,
  inspect,
}: {
  commands: Command[];
  inspect: (id: string) => void;
}) {
  const { t } = useLanguage();
  const d = useDisplay();
  const [detail, select] = useState<Entry>();
  const recent = useQuery(resource<Datum[]>("/monitor/activity"));
  const trading = useQuery(
    resource<{ rows: TradingRow[] }>("/trading/feed?view=events&limit=50"),
  );
  const audit = useQuery({
    ...resource<Audit[]>("/admin/audit"),
    refetchInterval: 30000,
  });
  const error = recent.error || trading.error || audit.error;
  if (error) return <ErrorView error={error} />;
  if (!recent.data || !trading.data || !audit.data) return <Loading />;
  const entries: Entry[] = [
    ...commands.map((c) => ({
      id: "cmd:" + c.id,
      at: c.updatedAt,
      kind: d.kind("command"),
      strategy: c.strategyId,
      label: c.controlId + " · " + t(c.status as "pending"),
      command: c.id,
    })),
    ...recent.data.map((r) => ({
      id: [r.strategyId, r.kind, r.id].join(":"),
      at: r.observedAt,
      kind: d.kind(r.kind),
      strategy: r.strategyId,
      label: d.value(r.data.message ?? r.data.code ?? r.data.symbol ?? r.id),
      record: r,
    })),
    ...trading.data.rows.map((r) => ({
      id: ["trade", r.strategyId, r.semantic, r.id].join(":"),
      at: r.occurredAt ?? r.observedAt,
      kind: d.field(d.kind(r.semantic)),
      strategy: r.strategy,
      label: [
        r.value.symbol,
        r.value.side && d.tableValue("side", r.value.side),
        r.value.status && evidenceText(d, "status", r.value.status, r.semantic),
        r.value.reason ?? r.value.code ?? r.value.fill_price ?? r.value.amount,
      ]
        .filter(Boolean)
        .join(" · "),
      trade: r,
    })),
    ...audit.data.map((a) => ({
      id: "audit:" + a.id,
      at: a.at,
      kind: t("audit"),
      strategy: a.strategyId,
      label: a.action + " · " + a.actor,
      audit: a.details,
    })),
  ];
  const close = () => select(undefined);
  return (
    <section className="grid min-w-0 gap-2">
      <p className="text-xs text-muted-foreground">{t("activityWindow")}</p>
      <ol className="monitor-panel min-w-0 divide-y">
        {entries
          .sort((a, b) => b.at - a.at)
          .slice(0, 50)
          .map((e) => (
            <li key={e.id} className="min-w-0">
              <button
                data-slot="activity-entry"
                className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3 text-left hover:bg-muted sm:grid-cols-[9rem_minmax(0,1fr)_auto]"
                onClick={() => (e.command ? inspect(e.command) : select(e))}
              >
                <Badge>{e.kind}</Badge>
                <span className="col-span-2 row-start-2 grid min-w-0 sm:col-span-1 sm:row-start-auto">
                  <span className="truncate">{e.label}</span>
                  <small className="truncate text-muted-foreground">
                    {e.strategy}
                  </small>
                </span>
                <time className="text-xs tabular-nums text-muted-foreground">
                  {timestamp(e.at)}
                </time>
              </button>
            </li>
          ))}
        {!entries.length && <li className="empty-inline">{t("noEvents")}</li>}
      </ol>
      {detail &&
        (detail.trade ? (
          <RowDetail row={detail.trade} close={close} />
        ) : (
          <Modal
            open
            title={detail.kind}
            onOpenChange={(o) => {
              if (!o) close();
            }}
          >
            <p className="mb-3 wrap-anywhere">
              {detail.label} · {timestamp(detail.at)}
            </p>
            <Evidence data={detail.record?.data ?? detail.audit} />
            {detail.record && (
              <RelatedRecords
                strategyId={detail.record.strategyId}
                associations={detail.record.associations}
              />
            )}
          </Modal>
        ))}
    </section>
  );
}
