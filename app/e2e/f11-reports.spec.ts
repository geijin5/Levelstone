import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen } from "./fixtures";

// F11 Run the P&L, drill in, export. Saved reports are not built: F11-E4 is blocked.

test.use(asDemo);

test.describe("F11 reports", () => {
  test("F11-H1 P&L this fiscal year shows income; balance sheet balances", async ({ page }) => {
    await page.goto("/reports");
    await expectAccessible(page);
    await page.getByRole("link", { name: /^Profit and loss Income minus/ }).click();
    await expect(page.getByRole("cell", { name: /Service income/ })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/reports/balance-sheet");
    await expect(page.getByRole("row", { name: /Total assets/ })).toBeVisible();
    await expect(seen(page, "These books don't balance")).toHaveCount(0);
    await expectAccessible(page);
  });

  test("F11-E3 an empty period says so", async ({ page }) => {
    await page.goto("/reports/profit-and-loss?preset=custom&from=2001-01-01&to=2001-12-31");
    await expect(seen(page, "No activity in this period.")).toBeVisible();
  });

  test("F11-E5 start after end shows a warning, not an error", async ({ page }) => {
    await page.goto("/reports/profit-and-loss?preset=custom&from=2026-12-31&to=2026-01-01");
    await expect(seen(page, "The start date is after the end date")).toBeVisible();
  });

  test("F11-N1 impossible or junk dates in the URL don't crash", async ({ page }) => {
    for (const q of ["from=2026-02-30&to=2026-03-01", "from=2026-13-01&to=2026-12-01", "from=abc&to=def", "to=9999-99-99"]) {
      await page.goto(`/reports/profit-and-loss?preset=custom&${q}`);
      await expect(page.getByRole("heading", { name: "Profit and loss", level: 1 })).toBeVisible();
      await page.goto(`/reports/balance-sheet?preset=custom&${q}`);
      await expect(page.getByRole("heading", { name: "Balance sheet", level: 1 })).toBeVisible();
    }
  });

  test("F11-N2 an unknown report is a not-found page", async ({ page }) => {
    await page.goto("/reports/no-such-report");
    await expect(seen(page, /could not be found/i)).toBeVisible();
  });

  test("F11-E6 browser in another time zone sees the same dates", async ({ browser }) => {
    const ctx = await browser.newContext({ ...asDemo, timezoneId: "Pacific/Kiritimati" }); // UTC+14
    const page = await ctx.newPage();
    await page.goto("/sales");
    const chicago = await browser.newContext({ ...asDemo, timezoneId: "America/Chicago" });
    const p2 = await chicago.newPage();
    await p2.goto("/sales");
    const firstDate = async (p: typeof page) => (await p.getByRole("row").nth(1).getByRole("cell").first().textContent())?.trim();
    expect(await firstDate(page)).toBe(await firstDate(p2));
    await ctx.close();
    await chicago.close();
  });

  test("F11-E7 mobile 390px: reports fit", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of ["/reports", "/reports/profit-and-loss", "/reports/balance-sheet", "/reports/general-ledger", "/reports/trial-balance", "/reports/ar-aging", "/reports/ap-aging?view=detail"]) {
      await page.goto(url);
      await expectNoSideScroll(page);
    }
  });
});

test.describe("F11 M6 reports", () => {
  test("F11-H2 drill from a P&L account into its lines, then into a transaction", async ({ page }) => {
    await page.goto("/reports/profit-and-loss");
    await page.getByRole("link", { name: /Service income/ }).first().click();
    await page.waitForURL(/\/reports\/general-ledger\?.*account=/);
    await expect(page.getByRole("heading", { name: /^Transaction detail: Service income/, level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: /Service income/ }).getByRole("row", { name: /Opening balance/ })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("region", { name: /Service income/ }).getByRole("link").first().click();
    await expect(page).toHaveURL(/\/(sales|invoices|payments|transactions|expenses|accounting)\//);
  });

  test("F11-E1 cash basis changes the P&L and says so", async ({ page }) => {
    await page.goto("/reports/profit-and-loss");
    const accrual = await page.getByRole("row", { name: /^Net income/ }).textContent();
    await label(page, "Basis").selectOption("cash");
    await page.getByRole("button", { name: "Run report" }).click();
    await expect(page).toHaveURL(/basis=cash/);
    await expect(seen(page, /Cash basis/)).toBeVisible();
    expect(await page.getByRole("row", { name: /^Net income/ }).textContent()).not.toBe(accrual);
  });

  test("F11-E2 export: the CSV has the report's rows, money as plain numbers", async ({ page }) => {
    await page.goto("/reports/trial-balance");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export CSV" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^Trial_balance_\d{4}-\d{2}-\d{2}\.csv$/);
    const text = (await (await dl.createReadStream()).toArray()).join("");
    expect(text).toContain("Account,Debit,Credit");
    expect(text).toMatch(/Total,(\d+\.\d{2}),\1\r/);
    const [dl2] = await Promise.all([page.waitForEvent("download"), (async () => { await page.goto("/reports/ar-aging?view=detail"); await page.getByRole("link", { name: "Export CSV" }).click(); })()]);
    expect((await (await dl2.createReadStream()).toArray()).join("")).toContain("Name,Type,No.,Date,Due,Days past due,Age,Open balance");
  });

  test("F11-H3 general ledger, trial balance and both agings run and pass axe", async ({ page }) => {
    await page.goto("/reports/general-ledger");
    await expect(page.getByRole("region", { name: /Checking/ }).first()).toBeVisible();
    await expectAccessible(page);
    await page.goto("/reports/trial-balance");
    await expect(seen(page, "Debits and credits differ")).toHaveCount(0);
    await expect(page.getByRole("row", { name: /^Total/ })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/reports/ar-aging");
    await expect(page.getByRole("columnheader", { name: "Over 90 days" })).toBeVisible();
    await expectAccessible(page);
    await label(page, "View").selectOption("detail");
    await page.getByRole("button", { name: "Run report" }).click();
    await expect(page.getByRole("columnheader", { name: "Days late" }).first()).toBeVisible();
    await expectAccessible(page);
    await page.goto("/reports/ap-aging");
    await expectAccessible(page);
  });

  test("F11-N3 export needs a signed-in member; an unknown report is 404", async ({ page, browser }) => {
    expect((await page.request.get("/reports/no-such/export")).status()).toBe(404);
    expect((await page.request.get("/reports/cash-flow/export")).status()).toBe(404);
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const r = await anon.request.get("/reports/trial-balance/export", { maxRedirects: 0 });
    expect([302, 303, 307, 401]).toContain(r.status());
    await anon.close();
  });
});
