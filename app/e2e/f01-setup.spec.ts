import { test, expect, expectAccessible, expectNoSideScroll, freshEmail, signUpAndConfirm } from "./fixtures";

// F01 Owner sets up the company (S01). Bank connection (S06) is not built: F01-H2 is blocked.

test.describe("F01 set up the company", () => {
  test("F01-H1 setup creates books with a starter chart of accounts", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("f01"));
    await expectAccessible(page);
    await page.getByLabel("Business name").fill("Brightwater Plumbing");
    await page.getByLabel("Time zone").selectOption("America/Denver");
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL("/");
    await expect(page.getByText("Brightwater Plumbing").first()).toBeVisible();
    await page.goto("/accounting/accounts");
    await expect(page.getByRole("cell", { name: /Checking/ }).first()).toBeVisible();
  });

  test("F01-E1 empty name is refused; a long name with emoji and accents is kept exactly", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("f01e"));
    await page.getByRole("button", { name: "Create my books" }).click();
    await expect(page.getByText("Enter your business name")).toBeVisible();
    const name = "Café Zoë & Søn 🍰 Bakery and Catering Company of the Upper Valley";
    await page.getByLabel("Business name").fill(name);
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL("/");
    await expect(page.getByText(name).first()).toBeVisible();
    await expectNoSideScroll(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSideScroll(page);
  });

  test("F01-E2 double click on Create my books makes one company", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("f01d"));
    await page.getByLabel("Business name").fill("Only Once LLC");
    await page.getByRole("button", { name: "Create my books" }).dblclick();
    await page.waitForURL("/");
    await page.goto("/setup");
    await page.waitForURL("/"); // setup is closed once there's a company
    // the account page lists every company this login would erase: there must be exactly one
    await page.goto("/account");
    await expect(page.getByText("permanently erases Only Once LLC:")).toBeVisible();
  });

  test("F01-E3 refresh mid-setup keeps you on setup, signed in", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("f01r"));
    await page.getByLabel("Business name").fill("Half typed");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Set up your books" })).toBeVisible();
  });

  test("F01-A11Y setup at 390px: no sideways scroll, keyboard can submit", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpAndConfirm(page, freshEmail("f01m"));
    await expectNoSideScroll(page);
    await page.getByLabel("Business name").fill("Keyboard Co");
    await page.getByLabel("Business name").press("Enter");
    await page.waitForURL("/");
  });
});
