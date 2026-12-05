import { test, expect, expectAccessible, expectNoSideScroll, asDemo } from "./fixtures";

// The landing page (launch/landing.md): WL-*

test.describe("WL landing page", () => {
  test("WL-1 signed out, / shows the landing page, and its button leads to sign-up", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1, name: "Bookkeeping that stays where you left it." })).toBeVisible();
    await expect(page.getByRole("img", { name: /Home screen/ })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "Join the free beta" }).first().click();
    await expect(page).toHaveURL(/\/sign-up$/);
  });

  test("WL-2 the page says it's free and makes no claim it can't back", async ({ page }) => {
    await page.goto("/");
    const pricing = page.getByRole("region", { name: "Pricing" });
    await expect(pricing.getByText("$0", { exact: true })).toBeVisible();
    await expect(pricing.getByText(/we add nothing/)).toBeVisible();
    expect(await pricing.innerText()).not.toMatch(/\$[1-9]/); // no price but $0
    // no fake proof: nothing that reads like a count of customers, a rating or a quote
    const body = await page.locator("main").innerText();
    expect(body).not.toMatch(/trusted by|\d[\d,]*\+ (businesses|customers|users)|\d{1,3}(,\d{3})+ (businesses|customers|users)|★|rated \d/i);
    // what isn't built yet says so
    await expect(page.getByText("Export everything in one download.")).toBeVisible();
    await expect(page.locator("li", { hasText: "Export everything in one download." }).getByText("Coming")).toBeVisible();
  });

  test("WL-3 FAQ answers open from the keyboard", async ({ page }) => {
    await page.goto("/");
    const q = page.getByText("How do I leave?");
    await q.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/from the Account page/)).toBeVisible();
  });

  test("WL-4 at phone width nothing scrolls sideways, and Sign in is reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expectNoSideScroll(page);
    await page.getByRole("link", { name: "Sign in" }).first().click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });

});

test.describe("WL signed in", () => {
  test.use(asDemo);
  test("WL-5 signed in, / is still Home, not the landing page, with the Beta label", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Bookkeeping that stays where you left it." })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Home" }).first()).toBeVisible();
    await expect(page.getByRole("banner").getByText("Beta", { exact: true })).toBeVisible();
  });
});
