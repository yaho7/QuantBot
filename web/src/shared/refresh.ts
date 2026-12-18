export type Change = { strategyId: string; topic: string };

// Only invalidate the mounted window of a stream. Historical cursors and
// portfolio cohorts have independent refresh policies.
export function affected(path: string, { strategyId, topic }: Change) {
  if (path.startsWith("/trading/")) {
    if (topic !== "trading" && topic !== "controls") return false;
    if (path === "/trading/accounts") return true;
    if (!path.startsWith("/trading/feed?")) return false;
    const q = new URLSearchParams(path.split("?")[1]);
    return (
      !Number(q.get("offset")) &&
      (!q.get("strategyId") || q.get("strategyId") === strategyId)
    );
  }
  if (path === "/monitor/status")
    return topic === "telemetry" || topic === "status";
  if (path === "/monitor/activity")
    return topic === "alerts" || topic === "telemetry";
  if (
    path === "/strategies" ||
    path.startsWith("/admin/strategies") ||
    path === "/admin/diagnostics"
  )
    return topic === "status";
  if (path === "/alerts") return topic === "alerts";
  if (
    topic === "commands" &&
    (path.startsWith("/commands") || path === "/admin/audit")
  )
    return true;
  const base = "/strategies/" + strategyId;
  if (path === base) return topic === "status";
  if (!path.startsWith(base + "/")) return false;
  const route = path.slice(base.length + 1);
  if (route === "controls")
    return ["commands", "controls", "status"].includes(topic);
  if (route === "capabilities")
    return topic === "status" || topic === "controls";
  if (topic !== "controls" && topic !== "telemetry") return false;
  if (/[?&]before(At|Id|StrategyId)=/.test(path)) return false;
  if (
    route === "capability-data" ||
    route.startsWith("capabilities/") ||
    route.startsWith("resources/")
  )
    return true;
  return (
    topic === "telemetry" &&
    (route === "telemetry" ||
      route === "series" ||
      route.startsWith("records?") ||
      route.startsWith("related?") ||
      route.startsWith("history?"))
  );
}
