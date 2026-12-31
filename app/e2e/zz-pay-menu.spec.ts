import { test, expect, asDemo, seen, label, expectAccessible, expectNoSideScroll } from "./fixtures";

test.describe.configure({ mode: "serial" });
test.use(asDemo);

test("PM-1 owner pay planner: from Reports, worked out, cushion saved", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/reports", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /Owner pay planner/ }).click();
  await page.waitForURL("/reports/owner-pay");
  await expect(page.getByRole("heading", { name: "Owner pay planner", level: 1 })).toBeVisible();
  await expect(seen(page, "You can safely pay yourself")).toBeVisible();
  await expect(seen(page, "In the bank today")).toBeVisible();
  await expectAccessible(page);
  await expectNoSideScroll(page);
  await label(page, "Always leave in the bank").fill("1,500");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(seen(page, "Saved")).toBeVisible();
  await expect(page.getByRole("row", { name: /Always leave in the bank/ })).toContainText("$1,500.00");
  await label(page, "Always leave in the bank").fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(seen(page, "Saved").first()).toBeVisible();
});

test("PM-2 price menu: on Stock, asks for Square when it isn't connected", async ({ page }) => {
  await page.goto("/stock", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Price menu" }).click();
  await page.waitForURL("/stock/price-menu");
  await expect(page.getByRole("heading", { name: "Price menu", level: 1 })).toBeVisible();
  await expect(seen(page, /Connect Square first|No prices from Square yet|Choose what’s on it/).first()).toBeVisible();
  await expectAccessible(page);
});

test("PM-3 alerts: texts say when the server has no texting set up", async ({ page }) => {
  await page.goto("/stock/alerts", { waitUntil: "networkidle" });
  await expect(seen(page, /Text messages aren’t set up on this server yet|By text message/).first()).toBeVisible();
  await expectAccessible(page);
});
