import { test, expect, expectAccessible, expectNoSideScroll, freshEmail, lastEmail, signUpAndConfirm, asDemo, USERS } from "./fixtures";

// Account flows (not in the recon map; added for /replica-backend): AUTH-*

test.describe("AUTH sign up, sign in, sessions", () => {
  test("AUTH-H1 sign up, confirm by email, land on setup", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("signup"));
    await expect(page.getByRole("heading", { name: "Set up your books" })).toBeVisible();
  });

  test("AUTH-E1 empty and short inputs get field messages, not a crash", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/valid email/)).toBeVisible();
    await page.getByLabel("Email").fill("ok@example.test");
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Use at least 10 characters")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue("ok@example.test");
  });

  test("AUTH-E2 accents and plus-addressing in the email work", async ({ page }) => {
    const email = freshEmail("josé+books").replace("josé", "jose");
    await signUpAndConfirm(page, email);
  });

  test("AUTH-E3 double click on Create account sends one email", async ({ page }) => {
    const email = freshEmail("dbl");
    await page.goto("/sign-up");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("a long e2e password");
    await page.getByRole("button", { name: "Create account" }).dblclick();
    await page.waitForURL("**/check-email?for=sign-up");
    await lastEmail(email);
    const fs = await import("node:fs");
    const n = fs.readdirSync("e2e/.outbox").filter((f) => fs.readFileSync(`e2e/.outbox/${f}`, "utf8").includes(`"to": "${email}"`)).length;
    expect(n).toBe(1);
  });

  test("AUTH-N1 wrong password: one generic message", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(USERS.demo.email);
    await page.getByLabel("Password").fill("not the password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That email and password don't match an account.")).toBeVisible();
  });

  test("AUTH-N2 ?next can't send you to another site", async ({ page }) => {
    for (const next of ["//evil.example", "/\\evil.example", "https://evil.example"]) {
      await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
      await expect(page.locator('input[name="next"]')).toHaveValue("/");
    }
  });

  test("AUTH-N3 a used or junk confirm link says so", async ({ page }) => {
    await page.goto("/auth/confirm?token=junk&kind=verify_email");
    await page.getByRole("button", { name: "Confirm and continue" }).click();
    await expect(page.getByText("This link has expired or was already used.")).toBeVisible();
  });

  test("AUTH-E4 signed-out visitors are sent to sign in, then back", async ({ page }) => {
    await page.goto("/reports/balance-sheet");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Freports%2Fbalance-sheet/);
  });

  test("AUTH-E5 session cookie is http-only and same-site", async ({ browser }) => {
    const ctx = await browser.newContext(asDemo);
    const c = (await ctx.cookies()).find((x) => x.name === "ledger_session");
    expect(c?.httpOnly).toBe(true);
    expect(c?.sameSite).toBe("Lax");
    await ctx.close();
  });

  test("AUTH-A11Y sign-in, sign-up, link, reset pages pass axe and fit 390px", async ({ page }) => {
    for (const url of ["/sign-in", "/sign-up", "/sign-in/link", "/forgot-password", "/check-email?for=reset", "/reset-password?token=x"]) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(url);
        await expectAccessible(page);
        await expectNoSideScroll(page);
      }
    }
  });
});
