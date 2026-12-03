import { test, expect, expectAccessible, expectNoSideScroll, asDemo } from "./fixtures";

// F11 Run the P&L, drill in, export. Drill-down, cash basis, export and saved reports are not
// built: F11-H2, F11-E1, F11-E2, F11-E4 are blocked.

test.use(asDemo);

test.describe("F11 reports", () => {
  test("F11-H1 P&L this fiscal year shows income; balance sheet balances", async ({ page }) => {
    await page.goto("/reports");
    await expectAccessible(page);
    await page.getByRole("link", { name: /Profit and loss/ }).click();
    await expect(page.getByRole("cell", { name: /Service income/ })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/reports/balance-sheet");
    await expect(page.getByRole("row", { name: /Total assets/ })).toBeVisible();
    await expect(page.getByText("These books don't balance")).toHaveCount(0);
    await expectAccessible(page);
  });

  test("F11-E3 an empty period says so", async ({ page }) => {
    await page.goto("/reports/profit-and-loss?preset=custom&from=2001-01-01&to=2001-12-31");
    await expect(page.getByText("No activity in this period.")).toBeVisible();
  });

  test("F11-E5 start after end shows a warning, not an error", async ({ page }) => {
    await page.goto("/reports/profit-and-loss?preset=custom&from=2026-12-31&to=2026-01-01");
    await expect(page.getByText("The start date is after the end date")).toBeVisible();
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
    await expect(page.getByText(/could not be found/i)).toBeVisible();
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
    for (const url of ["/reports", "/reports/profit-and-loss", "/reports/balance-sheet"]) {
      await page.goto(url);
      await expectNoSideScroll(page);
    }
  });
});
