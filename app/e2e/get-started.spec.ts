import { test, expect, expectAccessible, expectNoSideScroll, freshEmail, signUpAndConfirm, label, asDemo, asViewer } from "./fixtures";

// Home for new books: the "Get your books ready" checklist (GS-*)

const CARD = /^Get your books ready/;

test("GS-1 new books open to a checklist that ticks off as things get done, and can be hidden and brought back", async ({ page }) => {
  await signUpAndConfirm(page, freshEmail("gs"));
  await label(page, "Business name").fill("Fresh Start LLC");
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.waitForURL("/");
  await expect(page.getByRole("heading", { name: "Get your books ready: 0 of 4 done" })).toBeVisible();
  // nothing to close in books that were opened a minute ago
  await expect(page.getByText(/isn’t closed yet/)).toHaveCount(0);
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSideScroll(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole("link", { name: "Create an invoice" }).first().click();
  await expect(page).toHaveURL(/\/sales\/invoices\/new$/);
  await page.goto("/");
  await page.getByRole("link", { name: "Add an account" }).click();
  await expect(page).toHaveURL(/\/accounting\/accounts\/new$/);

  // nothing to bring back while it's on Home
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Invoice style" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show setup checklist" })).toHaveCount(0);

  await page.goto("/");
  await page.getByRole("button", { name: "Hide this list" }).click();
  await expect(page.getByText(/To bring it back, go to Settings/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: CARD })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Money owed to you" })).toBeVisible();
  await expect(page.getByRole("heading", { name: CARD })).toHaveCount(0);

  await page.goto("/settings");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Show setup checklist" }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole("heading", { name: CARD })).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Invoice style" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show setup checklist" })).toHaveCount(0);
});

for (const [who, state] of [["books already in use", asDemo], ["someone who can only read", asViewer]] as const) {
  test.describe(who, () => {
    test.use(state);
    test(`GS-2 no checklist for ${who}`, async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Money owed to you" })).toBeVisible();
      await expect(page.getByRole("heading", { name: CARD })).toHaveCount(0);
    });
  });
}
