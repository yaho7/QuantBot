import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { resource, type Strategy } from "../shared/api";
import { useDisplay } from "../shared/display";
import { useLanguage } from "../shared/i18n";
import { Choices, ErrorView } from "../shared/ui";
import { Page } from "./App";
import { TradingFeed } from "./trading";
const statuses = [
  "created",
  "submitted",
  "accepted",
  "partially_filled",
  "filled",
  "pending_cancel",
  "cancelled",
  "rejected",
  "expired",
  "replaced",
  "unknown",
];
const tradeFields = [
  "order",
  "order_event",
  "fill",
  "events",
  "incident",
] as const;

const filterKeys = [
  "environment",
  "strategyId",
  "account",
  "symbol",
  "status",
  "from",
  "to",
  "order",
  "trace",
] as const;
function localTime(raw?: string) {
  if (!raw) return "";
  const date = new Date(Number(raw));
  return Number.isFinite(date.getTime())
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
}
export function Orders() {
  const { t } = useLanguage();
  const d = useDisplay();
  const [search, update] = useSearchParams();
  const kind = tradeFields.find((v) => v === search.get("tab")) ?? "order";
  const orders = kind === "order" || kind === "order_event";
  const strategies = useQuery(resource<Strategy[]>("/strategies"));
  const filters: Record<string, string> = {};
  for (const key of filterKeys) {
    const value = search.get(key);
    if (value && (key !== "status" || orders)) filters[key] = value;
  }
  const options = [
    t("orders"),
    t("tradeHistory"),
    t("fills"),
    t("tradeEvents"),
    t("alerts"),
  ];
  const select = (tab: string) => {
    const next = new URLSearchParams(filters);
    next.set("tab", tab);
    if (!["order", "order_event"].includes(tab)) next.delete("status");
    update(next, { preventScrollReset: true });
  };
  const fields = [
    [
      "environment",
      t("mode"),
      (["paper", "live"] as const).map((mode) => [mode, t(mode)]),
    ],
    [
      "strategyId",
      t("strategy"),
      strategies.data?.map((s) => [s.id, s.name]) ?? [],
    ],
    ["account", t("accounts")],
    ["symbol", d.field("symbol")],
    [
      "status",
      t("status"),
      statuses.map((status) => [status, d.tableValue("status", status)]),
    ],
    ["from", t("tradeFrom")],
    ["to", t("tradeTo")],
  ] as const;
  const invalid = !!(
    filters.from &&
    filters.to &&
    Number(filters.from) >= Number(filters.to)
  );
  return (
    <Page title={t("execution")}>
      <section className="grid min-w-0 gap-4">
        <Choices
          value={kind}
          label={t("tradeMonitor")}
          options={tradeFields.map((value, i) => ({
            value,
            label: options[i]!,
          }))}
          select={select}
        />
        {strategies.error && <ErrorView error={strategies.error} />}
        <form
          className="trade-filters" data-orders={orders}
          key={"form:" + search.toString()}
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams({ tab: kind });
            for (const [key, raw] of new FormData(e.currentTarget)) {
              const value = String(raw).trim();
              if (value)
                next.set(
                  key,
                  key === "from" || key === "to"
                    ? String(new Date(value).getTime())
                    : value,
                );
            }
            update(next, { preventScrollReset: true });
          }}
        >
          <FieldGroup>
            {fields.map(([key, label, choices]) => {
              if (key === "status" && !orders) return null;
              const date = key === "from" || key === "to";
              return (
                <Field key={key} data-invalid={invalid && date}>
                  <FieldLabel htmlFor={"trade-" + key}>{label}</FieldLabel>
                  {choices ? (
                    <NativeSelect
                      id={"trade-" + key}
                      name={key}
                      defaultValue={filters[key] ?? ""}
                      key={key + String(strategies.isSuccess)}
                    >
                      <NativeSelectOption value="">
                        {t("all")}
                      </NativeSelectOption>
                      {choices.map(([id, name]) => (
                        <NativeSelectOption value={id} key={id}>
                          {name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ) : (
                    <Input
                      id={"trade-" + key}
                      name={key}
                      type={date ? "datetime-local" : "search"}
                      aria-invalid={date && invalid}
                      defaultValue={
                        date ? localTime(filters[key]) : filters[key]
                      }
                    />
                  )}
                </Field>
              );
            })}
            <div className="flex flex-wrap items-end gap-2">
              <Button type="submit">{t("filterTrades")}</Button>
              <Button
                variant="outline"
                type="button"
                onClick={(e) => {
                  e.currentTarget.form?.reset();
                  update({ tab: kind }, { preventScrollReset: true });
                }}
              >
                {t("clearFilters")}
              </Button>
            </div>
          </FieldGroup>
          {(["order", "trace"] as const).map(
            (k) =>
              filters[k] && (
                <Field key={k}>
                  <FieldLabel htmlFor={"trade-" + k}>
                    {d.field(k + "_id")}
                  </FieldLabel>
                  <Input name={k} id={"trade-" + k} defaultValue={filters[k]} />
                </Field>
              ),
          )}
        </form>
        {invalid ? (
          <p role="alert" className="danger">
            {t("rangeError")}
          </p>
        ) : (
          <TradingFeed filters={filters} kind={kind} key={search.toString()} />
        )}
      </section>
    </Page>
  );
}
