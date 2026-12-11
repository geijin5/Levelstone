import { test, expect, asDemo } from "./fixtures";

// The rule (fixes.md #2): nothing pops up on its own and nothing tries to sell. Each main screen,
// left alone for a moment after loading, has no open dialog and no third-party frame or script.
// The source-level half is test/no-upsell.test.ts.
test.use(asDemo);

const SCREENS = ["/", "/sales", "/sales/invoices/new", "/sales/customers", "/expenses/expenses", "/banking", "/reports", "/reports/profit-and-loss", "/accounting/accounts", "/settings", "/search?q=a"];

for (const url of SCREENS) {
  test(`ADS-1 nothing pops up or sells on ${url}`, async ({ page }) => {
    const foreign: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (!["localhost", "127.0.0.1"].includes(u.hostname) && u.protocol.startsWith("http")) foreign.push(r.url());
    });
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.getByText(/upgrade (now|to)|free trial|special offer|go premium/i)).toHaveCount(0);
    expect(foreign, "requests to other sites").toEqual([]);
  });
}
