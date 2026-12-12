import { test, expect, expectAccessible, freshEmail, label, seen, signUpAndConfirm } from "./fixtures";

// Signing out after inactivity. New accounts only: these tests end the session they use.
test.describe("AUTH inactivity", () => {
  test("AUTH-I1 warns, stays on request, then signs out and comes back to the same page", async ({ page }) => {
    await page.clock.install();
    await signUpAndConfirm(page, freshEmail("idle"));
    await expect(page.getByRole("heading", { name: "Set up your books" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const warning = page.getByRole("dialog", { name: "Are you still there?" });

    await page.clock.fastForward("28:00");
    await expect(warning).toBeHidden();
    await page.clock.fastForward("01:20");
    await expect(warning).toBeVisible();
    await expectAccessible(page);
    await expect(page.getByRole("button", { name: "Stay signed in" })).toBeFocused();
    await page.mouse.move(5, 5); // a bump isn't an answer
    await page.mouse.move(50, 50);
    await expect(warning).toBeVisible();
    await page.getByRole("button", { name: "Stay signed in" }).click();
    await expect(warning).toBeHidden();

    await page.clock.fastForward("31:00"); // as after sleep: past the limit in one jump
    await page.waitForURL(/\/sign-in\?signed-out=idle&next=%2Fsetup/);
    await expect(seen(page, "You were signed out")).toBeVisible();
    await page.goto("/account"); // the server ended the session too
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test("AUTH-I2 the limit can be changed, and another tab's activity counts", async ({ page, context }) => {
    await page.clock.install();
    await signUpAndConfirm(page, freshEmail("idle-set"));
    await page.goto("/account");
    await label(page, "Sign me out after").selectOption("5");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Saved")).toBeVisible();
    await page.reload();
    await expect(label(page, "Sign me out after")).toHaveValue("5");
    await page.waitForLoadState("networkidle");
    const warning = page.getByRole("dialog", { name: "Are you still there?" });

    await page.clock.fastForward("04:20");
    await expect(warning).toBeVisible();
    const other = await context.newPage();
    await other.goto("/account");
    // activity recorded by the other tab, on this tab's clock
    const now = await page.evaluate(() => Date.now());
    await other.evaluate((t) => localStorage.setItem("levelstone_last_active", String(t)), now);
    await page.clock.runFor(2000);
    await expect(warning).toBeHidden();
    await other.close();

    await label(page, "Sign me out after").selectOption("0");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Saved")).toBeVisible();
    // the page's own timer is replaced when the refreshed layout finishes streaming in
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    await page.clock.fastForward("10:00:00");
    await expect(warning).toBeHidden();
    await expect(page).toHaveURL(/\/account$/);
  });
});
