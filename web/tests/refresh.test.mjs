import assert from "node:assert/strict";
import test from "node:test";
import { affected } from "../src/shared/refresh.ts";

test("trading changes target only matching live pages, never the curve", () => {
  const change = { strategyId: "alpha", topic: "trading" };
  for (const path of [
    "/trading/feed?view=fills&offset=0",
    "/trading/feed?strategyId=alpha",
    "/trading/accounts",
  ])
    assert.equal(affected(path, change), true, path);
  for (const path of [
    "/trading/feed?strategyId=beta",
    "/trading/feed?offset=30",
    "/trading/curve?hours=1",
    "/strategies/alpha/history?from=1",
    "/strategies",
  ])
    assert.equal(affected(path, change), false, path);
});
test("telemetry spares command queries and historical cursors", () => {
  const change = { strategyId: "alpha", topic: "telemetry" };
  assert.equal(affected("/strategies/alpha/history?from=1", change), true);
  assert.equal(affected("/strategies/beta/telemetry", change), false);
  assert.equal(
    affected("/strategies/alpha/records?kind=log&beforeAt=5", change),
    false,
  );
  assert.equal(affected("/strategies/alpha/controls", change), false);
  assert.equal(
    affected("/strategies/alpha/controls", { ...change, topic: "commands" }),
    true,
  );
});
