import { expect, test } from "@playwright/test";

test("shared paper balance, partial order, execution and scoped confirmation", async ({
  page,
}, info) => {
  const req = page.request,
    origin = "http://127.0.0.1:42357";
  const setup = (await (await req.get("/api/auth/setup")).json()).required;
  const auth = await req.post("/api/auth/" + (setup ? "setup" : "login"), {
    headers: { Origin: origin },
    data: { username: "browser-admin", password: "browser-test-password" },
  });
  expect(auth.ok()).toBeTruthy();
  const web = { Origin: origin, "X-CSRF-Token": (await auth.json()).csrf };
  let strategyId = "";
  for (const primary of [true, false]) {
    const result = await req.post("/api/admin/strategies", {
      headers: web,
      data: { name: primary ? "Blue River" : "North Ridge", mode: "paper" },
    });
    const { credential, strategy } = await result.json();
    if (primary) strategyId = strategy.id;
    const agent = await req.post("/api/agent/session", {
      headers: { Authorization: "Bearer " + credential.token },
      data: { bootId: "sample" },
    });
    const headers = { Authorization: "Bearer " + (await agent.json()).session };
    const trading = (semantic: string) => ({
      version: 1,
      semantic,
      environment: "paper",
    });
    const caps = ["account_snapshot", "order", "fill", "decision"].map(
      (id) => ({
        id,
        title: id,
        value_type: "object",
        kind: ["fill", "decision"].includes(id) ? "event" : "resource",
        trading: trading(id),
      }),
    );
    const registered = await req.put("/api/agent/capabilities", {
      headers,
      data: {
        revision: 0,
        capabilities: [
          ...caps,
          {
            id: "exit",
            title: "Close sample",
            kind: "action",
            value_type: "null",
            writable: true,
            risk: "high",
            confirm: true,
            trading: {
              ...trading("close_position"),
              account_id: "demo:one",
              scope: "position-7",
              includes_manual: false,
            },
          },
        ],
      },
    });
    expect(registered.ok(), await registered.text()).toBeTruthy();
    const now = Date.now();
    const snapshot = async (id: string, key: string, value: object) => {
      const response = await req.put("/api/agent/resources/" + id, {
        headers: { ...headers, "Idempotency-Key": "snapshot" },
        data: {
          revision: 1,
          resourceRevision: 0,
          observedAt: now,
          mode: "snapshot",
          items: [{ id: key, value }],
        },
      });
      expect(response.ok(), await response.text()).toBeTruthy();
    };
    await snapshot("account_snapshot", "demo:one", {
      account_id: "demo:one",
      environment: "paper",
      broker: "Sim",
      display_name: "Paper",
      currency: "USD",
      primary,
      equity: "10541.09",
      cash: "4300.90",
      buying_power: "5301",
      daily_pnl: "41.09",
      broker_status: "connected",
      risk_status: "normal",
      source: "sim",
    });
    if (!primary) continue;
    const series = await req.post("/api/agent/reports", {
      headers,
      data: { records: ["10500", "10541.09"].map((value, i) => ({
        kind: "equity", id: "balance" + i, observedAt: now - (2 - i) * 60000,
        data: { accountId: "demo:one", currency: "USD", value },
      })) },
    });
    expect((await series.json()).inserted).toBe(2);
    const base = {
      account_id: "demo:one",
      order_id: "entry",
      instrument_id: "stock:ABC",
      symbol: "ABC",
      side: "buy",
    };
    await snapshot("order", "entry", {
      ...base,
      status: "partially_filled",
      requested_quantity: "10",
      filled_quantity: "3",
      average_fill_price: "102.10",
    });
    const state = await req.put("/api/agent/state", {
      headers,
      data: {
        revision: 1,
        states: [{ id: "exit", value: null, observedAt: now, available: true }],
      },
    });
    expect(state.ok()).toBeTruthy();
    const events = await req.post("/api/agent/events", {
      headers,
      data: {
        revision: 1,
        records: [
          {
            id: "f",
            capabilityId: "fill",
            observedAt: now,
            associations: { trace_id: "run7" },
            value: {
              ...base,
              version: 1,
              fill_id: "f",
              fill_quantity: "3",
              quantity_type: "incremental",
              fill_price: "102.10",
              reference_type: "signal",
              reference_price: "102",
              currency: "USD",
              source: "sim",
              occurred_at: now,
            },
          },
          {
            id: "d",
            capabilityId: "decision",
            observedAt: now - 100,
            associations: { trace_id: "run7" },
            value: { reason: "Signal retained", occurred_at: now - 100 },
          },
          ...[1, 2, 3, 4, 5].map(i => ({
            id: "prior-" + i, capabilityId: "decision",
            observedAt: now - i * 1000,
            value: {reason: "Prior review " + i, occurred_at: now - i * 1000},
          })),
        ],
      },
    });
    expect((await events.json()).inserted).toBe(7);
  }
  await page.goto("/");
  const chart = page.getByRole("region", {name: "账户总权益"});
  await expect(chart.locator(".recharts-area-curve")).toBeVisible();
  await expect(page.locator('[data-slot="card"]').first()).toHaveCSS("border-radius", "24px");
  await expect(page.locator("body")).toHaveCSS("font-family", /Inter/);
  await chart.getByRole("radio", {name:"权益变动"}).click();
  await expect(chart.getByRole("radio", {name:"权益变动"})).toBeChecked();
  await page.locator('.topbar a[href="/accounts"]').click();
  await expect(page.getByText(/10,541\.09/).first()).toBeVisible();
  await expect(page.getByText("demo:one", { exact: false })).toHaveCount(2);
  for (const mode of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
    for (const path of ["accounts", "orders"]) {
      await page.goto("/" + path);
      await expect(
        page
          .locator("tbody").getByText(path === "accounts" ? "Blue River" : "部分成交", {
            exact: false,
          })
          .first(),
      ).toBeVisible();
      for (const width of [390, 430, 768, 1280, 1600]) {
        await page.setViewportSize({ width, height: 900 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBeTruthy();
        await expect(page.locator(".monitor-panel").first()).toHaveCSS("border-radius", "24px");
        await expect(page.locator(".topbar nav a").first()).toHaveCSS("border-radius", "18px");
        if (path === "accounts") {
          const table = page.locator(".account-table");
          expect(await table.evaluate(el => el.scrollWidth <= el.parentElement!.clientWidth)).toBeTruthy();
        }
        if (path === "orders") {
          for (const selector of ["#trade-symbol", "select", "button"]) {
            await expect(page.locator(".trade-filters " + selector).first()).toHaveCSS("border-radius", "18px");
          }
        }
        await page.screenshot({
          path: info.outputPath(path + "-" + mode + "-" + width + ".png"),
          fullPage: true,
        });
      }
    }
  }
  await page.getByRole("radio", { name: "交易动态", exact: true }).click();
  await expect(page.getByText("Signal retained", {exact:true})).toBeVisible();
  await expect(page.locator(".recharts-scatter-symbol")).toHaveCount(7);
  await expect(page.locator("form.trade-filters")).toHaveCount(1);
  await page.locator("#trade-symbol").fill("OTHER");
  await page.getByRole("button", {name:"筛选记录"}).click();
  await expect(page.getByText("暂无记录", {exact:true})).toBeVisible();
  await page.reload();
  await expect(page.locator("#trade-symbol")).toHaveValue("OTHER");
  await page.getByRole("button", {name:"清除筛选"}).click();
  await expect(page.getByText("Signal retained", {exact:true})).toBeVisible();
  await page.getByRole("radio", { name: "成交", exact: true }).click();
  await expect(page.locator("form.trade-filters")).toHaveCount(1);
  await expect(page.getByText("9.80392157").first()).toBeVisible();
  await page.getByRole("button", { name: "详情", exact: true }).click();
  await expect(page.getByText("102.10", { exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: /run7/ }).click();
  await expect(page.getByText(/Signal retained/)).toBeVisible();
  await page.goto("/admin/activity");
  await expect(page.getByText("Signal retained", {exact:true})).toBeVisible();
  await page.getByText("Signal retained", {exact:true}).click();
  await expect(page.getByRole("dialog").getByText("Signal retained", {exact:true})).toBeVisible();
  await page.goto("/strategies/" + strategyId);
  const panel = page.locator("#strategy-controls");
  await panel.getByRole("button").filter({ hasText: "下发指令" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button").last().click();
  await expect(dialog).toHaveCSS("border-radius", "24px");
  await expect(dialog.getByText(/position-7/)).toBeVisible();
  await expect(dialog.getByText(/涉及人工持仓/)).toBeVisible();
});
