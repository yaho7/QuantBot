import { useEffect } from "react";
import { client } from "../shared/api";
import { affected, type Change } from "../shared/refresh";

export function useRealtime(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const source = new EventSource("/api/events");
    const pending = new Map<string, Change>();
    const histories = new Set<string>();
    let currentTimer: number | undefined;
    let historyTimer: number | undefined;
    function clear() {
      clearTimeout(currentTimer);
      clearTimeout(historyTimer);
      currentTimer = historyTimer = undefined;
      pending.clear();
      histories.clear();
    }
    function flush() {
      currentTimer = undefined;
      const changes = Array.from(pending.values());
      pending.clear();
      void client.invalidateQueries({
        refetchType: document.hidden ? "none" : "active",
        predicate: (query) => {
          const path = String(query.queryKey[0]);
          if (!changes.some((change) => affected(path, change))) return false;
          if (!path.includes("/history?")) return true;
          // Empty histories should show the first observation as soon as the
          // live value appears. Only populated charts need throttling.
          const payload = query.state.data as unknown[] | { points?: unknown[] } | undefined;
          if (!(Array.isArray(payload) ? payload.length : payload?.points?.length)) return true;
          histories.add(path);
          return false;
        },
      });
      if (histories.size && !historyTimer)
        historyTimer = window.setTimeout(() => {
          historyTimer = undefined;
          const paths = new Set(histories);
          histories.clear();
          void client.invalidateQueries({
            refetchType: document.hidden ? "none" : "active",
            predicate: (q) => paths.has(String(q.queryKey[0])),
          });
        }, 3000);
    }
    source.addEventListener("change", (event) => {
      const batch = JSON.parse((event as MessageEvent).data) as {
        reset?: boolean;
        changes?: Change[];
      };
      if (batch.reset) {
        clear();
        void client.invalidateQueries();
        return;
      }
      for (const change of batch.changes ?? []) {
        if (change.topic === "commands" || change.topic === "alerts") {
          void client.invalidateQueries({
            predicate: (q) => affected(String(q.queryKey[0]), change),
          });
        } else pending.set(change.topic + ":" + change.strategyId, change);
      }
      if (pending.size && !currentTimer)
        currentTimer = window.setTimeout(flush, 1000);
    });
    return () => {
      clear();
      source.close();
    };
  }, [enabled]);
}
