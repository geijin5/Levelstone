import { test, expect, expectAccessible, asDemo, asViewer } from "./fixtures";

// With no Stripe or Plaid keys (the main e2e server), both screens say so plainly (OO-*).
test.describe("OO switched off", () => {
  test.use(asDemo);
  test("OO-1 Card payments says it isn't switched on yet", async ({ page }) => {
    await page.goto("/settings/payments");
    await expect(page.getByRole("main").getByText("Card payments aren’t switched on here yet")).toBeVisible();
    await expect(page.getByRole("button", { name: /Set up with Stripe/ })).toHaveCount(0);
    await expectAccessible(page);
  });
  test("OO-2 Bank connections points to statement upload instead", async ({ page }) => {
    await page.goto("/banking/connections");
    await expect(page.getByRole("main").getByText("Bank connections aren’t switched on here yet")).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "uploading a statement" }).click();
    await expect(page).toHaveURL(/\/banking\/upload$/);
  });
});

test.describe("OO roles", () => {
  test.use(asViewer);
  test("OO-3 someone who can only read sees the page without the setup button", async ({ page }) => {
    await page.goto("/settings/payments");
    await expect(page.getByRole("heading", { level: 1, name: "Card payments" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Stripe/ })).toHaveCount(0);
  });
});
