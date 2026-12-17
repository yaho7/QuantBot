import { useEffect } from "react";
import { client } from "../shared/api";

export function useRealtime(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const source = new EventSource("/api/events");
    let refresh: ReturnType<typeof setTimeout> | undefined;
    source.addEventListener("change", (event) => {
      const batch = JSON.parse((event as MessageEvent).data) as {
        reset?: boolean;
        changes?: { strategyId: string; topic: string }[];
      };
      if (batch.reset) {
        void client.invalidateQueries();
        return;
      }
      const changes = batch.changes ?? [];
      if (changes.some(c => c.topic === "trading" || c.topic === "controls") && !refresh) {
        refresh = setTimeout(() => {
          refresh = undefined;
          void client.invalidateQueries({predicate: q => {
            const path = String(q.queryKey[0]);
            return path.startsWith("/trading/") && !/[?&]offset=[1-9]/.test(path);
          }});
        }, 1000);
      }
      void client.invalidateQueries({
        predicate: (query) => {
          const path = String(query.queryKey[0]);
          return changes.some(({ strategyId, topic }) => {
            if (topic === "trading") return false;
            if (
              path === "/strategies" ||
              path.startsWith("/admin/strategies") ||
              path === "/admin/diagnostics"
            )
              return true;
            if (topic === "alerts" && path.startsWith("/alerts")) return true;
            if (
              topic === "commands" &&
              (path.startsWith("/commands") || path === "/admin/audit")
            )
              return true;
            const base = "/strategies/" + strategyId;
            if (path !== base && !path.startsWith(base + "/")) return false;
            if (topic === "controls")
              return (
                path === base + "/controls" ||
                path === base + "/capabilities" ||
                path === base + "/capability-data" ||
                path.startsWith(base + "/capabilities/") ||
                path.startsWith(base + "/resources/")
              );
            if (topic === "commands") return path === base + "/controls";
            if (topic === "telemetry") return path !== base + "/controls";
            return true;
          });
        },
      });
    });
    return () => { clearTimeout(refresh); source.close(); };
  }, [enabled]);
}
