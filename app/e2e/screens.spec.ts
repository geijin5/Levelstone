import { test, expect, expectAccessible, expectNoSideScroll, asDemo } from "./fixtures";

// Every built screen, at both widths: axe WCAG 2.1 AA, no sideways scroll, no console errors.
test.use(asDemo);

const SCREENS = [
  ["S02", "/"], ["S13", "/accounting/accounts"], ["S16", "/sales/customers"], ["S21", "/sales/invoices/new"],
  ["S24", "/sales/payments/new"], ["S27", "/sales"], ["S39", "/reports"], ["S40", "/reports/profit-and-loss"],
  ["S40b", "/reports/balance-sheet"], ["stub", "/banking"], ["account", "/account"],
  ["S14", "/accounting/accounts/new"], ["S35", "/accounting/journal-entries/new"], ["S36", "/accounting/transfers/new"],
  ["S43", "/settings"], ["S46", "/settings/audit-log"], ["S72", "/settings/server"],
] as const;

for (const [id, url] of SCREENS) {
  for (const width of [1440, 390]) {
    test(`A11Y-${id}@${width} ${url}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(url);
      await expect(page.getByRole("main")).toHaveCount(1); // exactly one main landmark
      await page.waitForLoadState("networkidle");
      await expectNoSideScroll(page);
      await expectAccessible(page);
    });
  }
}

test("KBD-1 skip link, then the nav is reachable by Tab, with a visible focus ring", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
  const outline = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const cs = getComputedStyle(el);
    return `${cs.outlineStyle} ${cs.boxShadow}`;
  });
  expect(outline).not.toBe("none none");
});
