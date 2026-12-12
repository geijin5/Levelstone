import { test, expect, expectAccessible, expectNoSideScroll } from "./fixtures";

// Privacy policy, terms and the social image (replica/deploy.md preflight): LG-*

test.describe("LG legal pages and the social image", () => {
  test("LG-1 the privacy policy is public, marked as a draft, and names every outside service", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
    await expect(page.getByText("Draft for legal review")).toBeVisible();
    const table = page.getByRole("table");
    for (const name of ["Vercel", "Supabase", "Postmark", "Stripe", "Square"]) await expect(table.getByRole("cell", { name, exact: true })).toBeVisible();
    await expectAccessible(page);
  });

  test("LG-2 the terms are public, say it's free, and cover card payments and the Square connection", async ({ page }) => {
    await page.goto("/terms");
    await expect(page.getByRole("heading", { level: 1, name: "Terms" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Free", exact: true })).toBeVisible();
    await expect(page.getByText(/There’s no paid plan, and we take no cut/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Card payments" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Square connection and statements" })).toBeVisible();
    await expectAccessible(page);
  });

  test("LG-3 at phone width neither page scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of ["/privacy", "/terms"]) {
      await page.goto(url);
      await expectNoSideScroll(page);
    }
  });

  test("LG-4 the landing page and sign-up link to both", async ({ page }) => {
    await page.goto("/");
    const legal = page.getByRole("navigation", { name: "Legal" });
    await legal.getByRole("link", { name: "Privacy policy" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await page.goto("/sign-up");
    await expect(page.getByRole("link", { name: "terms" })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
  });

  test("LG-5 a shared link gets our 1200×630 social image", async ({ page, request }) => {
    await page.goto("/");
    const src = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(src).toMatch(/^https?:\/\/.+\/opengraph-image/);
    const r = await request.get(new URL(src!).pathname + new URL(src!).search);
    expect(r.status()).toBe(200);
    expect(r.headers()["content-type"]).toContain("image/png");
    const png = await r.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute("content", /Levelstone/);
  });
});
