import { test, expect, expectAccessible, expectNoSideScroll, freshEmail, signUpAndConfirm, asDemo, asSecond, label, seen } from "./fixtures";
import type { Page } from "@playwright/test";

// M2 accounting core: S13 actions, S14 account form, S15 register, S35 journal entry (F12),
// S36 transfer, void/delete, S43 settings with closing the books (F13), S46 audit log.

async function pick(page: Page, combo: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.getByRole("option", { name: option }).first().click();
}

async function newBooks(page: Page, name: string) {
  await signUpAndConfirm(page, freshEmail("m2"));
  await label(page, "Business name").fill(name);
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.waitForURL("/");
}

test.describe("S14 accounts", () => {
  test.use(asDemo);

  test("S14-H1 new bank account with an opening balance shows on the chart and in its register", async ({ page }) => {
    await page.goto("/accounting/accounts/new");
    await expectAccessible(page);
    await label(page, "Account type").selectOption({ label: "Bank" });
    await label(page, "Detail type").selectOption("Savings");
    await label(page, "Name").fill("Tax reserve 🏦");
    await label(page, "Number").fill("1015");
    await label(page, /^Balance$/).fill("4,250.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/accounts\?saved=/);
    await expect(seen(page, "Tax reserve 🏦 saved")).toBeVisible();
    const row = page.getByRole("row", { name: /Tax reserve/ });
    await expect(row).toContainText("$4,250.00");
    await row.getByRole("link", { name: /Tax reserve/ }).click();
    await expect(page.getByRole("heading", { name: "Tax reserve 🏦" })).toBeVisible();
    await expect(page.getByRole("row", { name: /Journal entry/ })).toContainText("$4,250.00");
    await expectAccessible(page);
  });

  test("S14-N1 empty name, missing type, and an opening balance on income are refused", async ({ page }) => {
    await page.goto("/accounting/accounts/new");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Choose an account type")).toBeVisible();
    await label(page, "Account type").selectOption({ label: "Bank" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Enter a name")).toBeVisible();
    // income accounts don't get the opening balance section at all
    await label(page, "Account type").selectOption({ label: "Income" });
    await expect(page.getByRole("group", { name: "Opening balance" })).toHaveCount(0);
  });

  test("S14-E1 duplicate account number is refused with a message", async ({ page }) => {
    await page.goto("/accounting/accounts/new");
    await label(page, "Account type").selectOption({ label: "Expense" });
    await label(page, "Name").fill("Duplicate number");
    await label(page, "Number").fill("1015");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Another account already uses that number")).toBeVisible();
  });

  test("S14-E2 sub-account only offers parents of the same type; edit keeps it", async ({ page }) => {
    await page.goto("/accounting/accounts/new");
    await label(page, "Account type").selectOption({ label: "Bank" });
    const parentOptions = await label(page, "Sub-account of").locator("option").allTextContents();
    expect(parentOptions).toContain("Checking");
    expect(parentOptions).not.toContain("Service income");
    await label(page, "Name").fill("Checking: payroll float");
    await label(page, "Sub-account of").selectOption({ label: "Checking" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/saved=/);
    await page.getByRole("button", { name: "Actions for Checking: payroll float" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(label(page, "Sub-account of")).toHaveValue(/.+/);
  });

  test("S13-E1 make inactive and back; built-in accounts can't be made inactive", async ({ page }) => {
    await page.goto("/accounting/accounts");
    await page.getByRole("button", { name: "Actions for Checking: payroll float" }).click();
    await page.getByRole("menuitem", { name: "Make inactive" }).click();
    await expect(seen(page, "Checking: payroll float is inactive")).toBeVisible();
    await expect(page.getByRole("row", { name: /payroll float/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Show inactive accounts" }).click();
    await page.getByRole("button", { name: "Actions for Checking: payroll float" }).click();
    await page.getByRole("menuitem", { name: "Make active" }).click();
    await expect(seen(page, "Checking: payroll float is active again")).toBeVisible();
    await page.getByRole("button", { name: /^Actions for Payments to deposit/ }).click();
    await expect(page.getByRole("menuitem", { name: "Make inactive" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

  test("S15-E1 register date filter, empty range, junk dates", async ({ page }) => {
    await page.goto("/accounting/accounts");
    await page.getByRole("link", { name: "Checking", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Money in" })).toBeVisible();
    const id = page.url().split("/accounts/")[1].split("/")[0];
    await page.goto(`/accounting/accounts/${id}/register?from=2001-01-01&to=2001-01-31`);
    await expect(seen(page, "Nothing in these dates")).toBeVisible();
    await page.goto(`/accounting/accounts/${id}/register?from=2026-02-30&to=nope`);
    await expect(page.getByRole("heading", { name: "Checking" })).toBeVisible();
    await page.goto("/accounting/accounts/not-a-uuid/register");
    await expect(seen(page, /could not be found/i)).toBeVisible();
  });
});

test.describe("F12 journal entry and S36 transfer", () => {
  test.use(asDemo);

  test("F12-H1 balanced entry saves; unbalanced shows the difference and is refused", async ({ page }) => {
    await page.goto("/accounting/journal-entries/new");
    await expectAccessible(page);
    await pick(page, "Line 1 account", /Office expenses|Office supplies/);
    await label(page, "Line 1 debit").fill("120.00");
    await pick(page, "Line 2 account", /^(\d+ )?Checking\b/);
    // line 2 is prefilled with the credit that balances it
    await expect(label(page, "Line 2 credit")).toHaveValue("120.00");
    await label(page, "Line 2 credit").fill("100.00");
    await expect(seen(page, "Off by $20.00")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /off by 0?20\.00/i).first()).toBeVisible();
    await label(page, "Line 2 credit").fill("120.00");
    await expect(seen(page, "Debits equal credits")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/journal-entries\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("heading", { name: /^Journal entry \d+$/ })).toBeVisible();
    await expectAccessible(page);
  });

  test("F12-N1 a line on Accounts receivable needs a name", async ({ page }) => {
    await page.goto("/accounting/journal-entries/new");
    await pick(page, "Line 1 account", /Accounts receivable/);
    await label(page, "Line 1 debit").fill("10");
    await pick(page, "Line 2 account", /Service income/);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /need a name/)).toBeVisible();
  });

  test("F12-E1 Save and new keeps you on a fresh form with a confirmation", async ({ page }) => {
    await page.goto("/accounting/journal-entries/new");
    await pick(page, "Line 1 account", /Owner/);
    await label(page, "Line 1 debit").fill("5");
    await pick(page, "Line 2 account", /^(\d+ )?Checking\b/);
    await page.getByRole("button", { name: "Save and new" }).click();
    await expect(seen(page, /Journal entry \d+ saved/)).toBeVisible();
    await expect(label(page, "Line 1 debit")).toHaveValue("");
  });

  test("S36-H1 transfer moves money between two accounts; same account refused", async ({ page }) => {
    await page.goto("/accounting/transfers/new");
    await expectAccessible(page);
    await label(page, /^From/).selectOption({ label: "Checking" });
    await expect(label(page, /^To\b/).locator("option", { hasText: /^Checking$/ })).toHaveCount(0);
    await label(page, /^To\b/).selectOption({ label: "Tax reserve 🏦" });
    await label(page, "Amount").fill("300");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/transfers\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("cell", { name: "$300.00" }).first()).toBeVisible();
    await page.goto("/accounting/accounts");
    await expect(page.getByRole("row", { name: /Tax reserve/ })).toContainText("$4,550.00");
  });

  test("VOID-H1 void a transfer: amounts leave the books, record stays marked void", async ({ page }) => {
    await page.goto("/accounting/transfers/new");
    await label(page, /^From/).selectOption({ label: "Checking" });
    await label(page, /^To\b/).selectOption({ label: "Tax reserve 🏦" });
    await label(page, "Amount").fill("1");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/transfers\/[0-9a-f-]{36}/);
    await page.getByRole("button", { name: "More actions for Transfer" }).click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Void it" }).click();
    await expect(seen(page, "Transfer is void")).toBeVisible();
    await page.goto("/accounting/accounts");
    await expect(page.getByRole("row", { name: /Tax reserve/ })).toContainText("$4,550.00");
  });

  test("VOID-N1 an invoice with a payment can't be voided until the payment is", async ({ page }) => {
    await page.goto("/sales?type=invoice");
    await page.getByRole("row").filter({ hasText: /Paid|Partial/ }).first().getByRole("link").first().click();
    await page.getByRole("button", { name: /^More actions for Invoice/ }).click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    await page.getByRole("button", { name: "Void it" }).click();
    await expect(seen(page, /Payments are applied to this invoice/)).toBeVisible();
  });

  test("VOID-H2 delete a journal entry goes back to the chart", async ({ page }) => {
    await page.goto("/accounting/journal-entries/new");
    await pick(page, "Line 1 account", /Owner/);
    await label(page, "Line 1 debit").fill("2");
    await pick(page, "Line 2 account", /^(\d+ )?Checking\b/);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/journal-entries\/[0-9a-f-]{36}/);
    const url = page.url().split("?")[0];
    await page.getByRole("button", { name: /^More actions for Journal entry/ }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete it" }).click();
    await page.waitForURL("**/accounting/accounts");
    await page.goto(url);
    await expect(seen(page, /could not be found/i)).toBeVisible();
  });
});

test.describe("F13 close the books, S43 settings, S46 audit log", () => {
  test("F13-H1 close through a date with a password; posting into it needs the password and is logged", async ({ page }) => {
    await newBooks(page, "Closing Test Co");
    await page.goto("/settings");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Edit Close the books" }).click();
    await label(page, "Books are").selectOption("closed");
    await label(page, "Closing date").fill("12/31/2025");
    await label(page, "Closing date").press("Tab");
    await label(page, "Closing password").fill("year-end-2025");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Books closed")).toBeVisible();
    await expect(seen(page, "Closed through 12/31/2025")).toBeVisible();

    await page.goto("/accounting/journal-entries/new");
    await label(page, "Date").fill("06/30/2025");
    await label(page, "Date").press("Tab");
    await pick(page, "Line 1 account", /Owner/);
    await label(page, "Line 1 debit").fill("50");
    await pick(page, "Line 2 account", /^(\d+ )?Checking\b/);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /closed period/)).toBeVisible();
    await label(page, "Closing password").fill("wrong one");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "That closing password isn't right")).toBeVisible();
    await label(page, "Closing password").fill("year-end-2025");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/journal-entries\/[0-9a-f-]{36}/);

    await page.goto("/settings/audit-log");
    await expectAccessible(page);
    await expect(seen(page, "closed period, with password").first()).toBeVisible();
    await expect(page.getByRole("row", { name: /Changed Company settings/ }).first()).toContainText("You");
  });

  test("S43-E1 company details: bad EIN refused, long name with accents saved, fits 390px", async ({ page }) => {
    await newBooks(page, "Settings Test Co");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings");
    await expectNoSideScroll(page);
    await page.getByRole("button", { name: "Edit Company" }).click();
    await label(page, "EIN").fill("123");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /9-digit/)).toBeVisible();
    await label(page, "EIN").fill("12-3456789");
    await label(page, "Business name").fill("Société Générale de Café Zoë et Fils, Atelier du Vieux Port");
    await label(page, "Business type").selectOption({ label: "LLC" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Company details saved")).toBeVisible();
    await expect(seen(page, "Société Générale de Café Zoë").first()).toBeVisible();
    await expectNoSideScroll(page);
  });

  test("ISO-2 a second user can't see the first user's accounts, registers or journal entries", async ({ browser }) => {
    const demo = await browser.newContext(asDemo);
    const d = await demo.newPage();
    await d.goto("/accounting/accounts");
    const reg = await d.getByRole("link", { name: /Tax reserve/ }).getAttribute("href");
    await demo.close();
    const second = await browser.newContext(asSecond);
    const s = await second.newPage();
    await s.goto(reg!);
    await expect(seen(s, /could not be found/i)).toBeVisible();
    await s.goto(reg!.replace("/register", "/edit"));
    await expect(seen(s, /could not be found/i)).toBeVisible();
    await second.close();
  });
});
