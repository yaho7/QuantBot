import { Evidence } from "./evidence";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { resource, type CapabilityRecord } from "../shared/api";
import { useLanguage } from "../shared/i18n";
import { useDisplay } from "../shared/display";
import { ErrorView, Loading, Modal, timestamp } from "../shared/ui";

export function RelatedRecords({
  strategyId,
  associations,
}: {
  strategyId: string;
  associations?: Record<string, string>;
}) {
  const display = useDisplay();
  const [selected, setSelected] = useState<[string, string]>();
  return (
    <>
      {Object.entries(associations ?? {})
        .filter(([, value]) => typeof value === "string")
        .map(([field, value]) => (
          <button
            type="button"
            className="text-button"
            key={field}
            onClick={() => setSelected([field, value])}
          >
            {display.field(field)} {value}
          </button>
        ))}
      {selected && (
        <RelatedDialog
          strategyId={strategyId}
          selected={selected}
          close={() => setSelected(undefined)}
        />
      )}
    </>
  );
}

function RelatedDialog({
  strategyId,
  selected,
  close,
}: {
  strategyId: string;
  selected: [string, string];
  close: () => void;
}) {
  const { t } = useLanguage();
  const display = useDisplay();
  const [field, value] = selected;
  const query = useQuery(
    resource<
      (Omit<CapabilityRecord, "capabilityId" | "revision"> & {
        occurredAt?: number;
        kind?: string;
        capabilityId?: string;
        revision?: number;
      })[]
    >(
      "/strategies/" +
        strategyId +
        "/related?" +
        new URLSearchParams({ field, value }),
    ),
  );
  return (
    <Modal
      title={t("relatedRecords")}
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <p>
        <code>
          {display.field(field)} {value}
        </code>
      </p>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorView error={query.error} />
      ) : (
        <ol
          className="mt-4 grid min-w-0 gap-4 border-l pl-4"
          aria-label={t("relatedRecords")}
        >
          {[...query.data].reverse().map((row) => (
            <li
              className="relative grid min-w-0 gap-2"
              key={[row.capabilityId ?? row.kind, row.id, row.revision].join(
                ":",
              )}
            >
              <span
                className="absolute top-1.5 -left-5 size-2 rounded-full bg-primary"
                aria-hidden
              />
              <header className="flex flex-wrap items-center justify-between gap-1">
                <strong className="break-all">
                  {row.capabilityId ?? display.kind(row.kind ?? "")}
                </strong>
                <time className="text-xs text-muted-foreground">
                  {timestamp(row.occurredAt ?? row.observedAt)}
                </time>
              </header>
              <Evidence data={row.value} />
            </li>
          ))}
          {!query.data.length && (
            <li className="empty-inline">{t("missing")}</li>
          )}
        </ol>
      )}
    </Modal>
  );
}
