import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, freshEmail, signUpAndConfirm, label, seen } from "./fixtures";

// /replica-build, accounting finishing: register rows edited in place (S15), customer and vendor
// opening balances (S18 S29), and a starter chart of accounts by kind of business (S01).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).filter({ visible: true }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function checkingRegister(page: Page) {
  await page.goto("/accounting/accounts");
  await page.getByRole("link", { name: "Checking", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Money in" })).toBeVisible();
  return page.url().split("/accounts/")[1].split("/")[0];
}

const rowWith = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });

async function addRow(page: Page, account: string, memo: string, out: string) {
  await page.getByRole("button", { name: "Add a row" }).click();
  await pick(page, "Account", account);
  await label(page, "Memo").fill(memo);
  await label(page, "Money out").fill(out);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rowWith(page, memo)).toBeVisible();
}

test.describe("accounting finishing", () => {
  test("AF-1 add a row to Checking, then edit it in place; the balance follows", async ({ page }) => {
    const memo = `Ink ${uniq()}`;
    await checkingRegister(page);
    await addRow(page, "Office supplies", memo, "42.50");
    await expect(rowWith(page, memo).getByText("$42.50")).toBeVisible();
    await expect(rowWith(page, memo).getByRole("link", { name: "Expense" })).toBeVisible();

    await rowWith(page, memo).getByRole("button", { name: /^Edit/ }).click();
    const form = page.getByRole("form", { name: /^Edit expense in Checking/ });
    await expect(form).toBeVisible();
    await expectAccessible(page);
    await label(page, "Money out").fill("60.00");
    await label(page, "Memo").fill(`${memo} and toner`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(rowWith(page, `${memo} and toner`).getByText("$60.00")).toBeVisible();
    await expect(form).toHaveCount(0);
  });

  test("AF-2 Escape cancels an edit and changes nothing; keyboard reaches Edit and Save", async ({ page }) => {
    const memo = `Keys ${uniq()}`;
    await checkingRegister(page);
    await addRow(page, "Office supplies", memo, "10.00");
    const edit = rowWith(page, memo).getByRole("button", { name: /^Edit/ });
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Date", exact: true })).toBeFocused();
    await label(page, "Money out").fill("99.00");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("form", { name: /^Edit expense/ })).toHaveCount(0);
    await expect(rowWith(page, memo).getByText("$10.00")).toBeVisible();

    await edit.focus();
    await page.keyboard.press("Enter");
    await label(page, "Money out").fill("11.00");
    await page.keyboard.press("Enter");
    await expect(rowWith(page, memo).getByText("$11.00")).toBeVisible();
  });

  test("AF-3 a transfer added in Checking shows in Savings and can be edited from there", async ({ page }) => {
    const memo = `Move ${uniq()}`;
    await checkingRegister(page);
    await addRow(page, "Savings", memo, "25.00");
    await expect(rowWith(page, memo).getByRole("link", { name: "Transfer" })).toBeVisible();
    await page.goto("/accounting/accounts");
    await page.getByRole("link", { name: "Savings", exact: true }).click();
    await rowWith(page, memo).getByRole("button", { name: /^Edit/ }).click();
    await expect(label(page, "Money in")).toHaveValue("25.00");
    await label(page, "Money in").fill("30.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(rowWith(page, memo).getByText("$30.00").first()).toBeVisible();
  });

  test("AF-4 invoices and payments open their own form; only bank and card registers can add rows", async ({ page }) => {
    await page.goto("/accounting/accounts");
    await page.getByRole("link", { name: "Accounts receivable", exact: true }).click();
    await expect(page.getByRole("link", { name: /^Open invoice of/ }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add a row" })).toHaveCount(0);
  });

  test("AF-5 a missing account or amount is caught; a stale tab is refused", async ({ page, context }) => {
    const memo = `Stale ${uniq()}`;
    const id = await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Choose an account")).toBeVisible();
    await pick(page, "Account", "Office supplies");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Enter an amount")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await addRow(page, "Office supplies", memo, "5.00");

    const other = await context.newPage();
    await other.goto(`/accounting/accounts/${id}/register`);
    await rowWith(other, memo).getByRole("button", { name: /^Edit/ }).click();
    await rowWith(page, memo).getByRole("button", { name: /^Edit/ }).click();
    await label(page, "Money out").fill("6.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(rowWith(page, memo).getByText("$6.00")).toBeVisible();
    await label(other, "Money out").fill("7.00");
    await other.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(other, /changed since you opened it/)).toBeVisible();
  });

  test("AF-6 at 390px the register and its edit panel don't scroll the page sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await checkingRegister(page);
    await expectNoSideScroll(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await expect(page.getByRole("form", { name: /^Add a row to Checking/ })).toBeVisible();
    await expectNoSideScroll(page);
    // the panel is taller than a phone: Save is reached by scrolling down, never cut off sideways
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
  });

  test("AF-7 reports-only: no Add a row, no Edit", async ({ browser }) => {
    const ctx = await browser.newContext(asViewer);
    const viewer = await ctx.newPage();
    await checkingRegister(viewer);
    await expect(viewer.getByRole("button", { name: "Add a row" })).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
    await ctx.close();
  });

  test("AF-8 a new customer with an opening balance owes it at once, as an open invoice", async ({ page }) => {
    const name = `Owed ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await expect(page.getByRole("heading", { name: "Opening balance" })).toBeVisible();
    await label(page, "Amount owed").fill("1,250.00");
    await label(page, "Owed as of").fill("01/01/2026");
    await page.keyboard.press("Tab");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "$1,250.00").first()).toBeVisible();
    await page.getByRole("link", { name: /^Invoice/ }).filter({ visible: true }).first().click();
    await expect(seen(page, "Opening balance").first()).toBeVisible();
  });

  test("AF-9 a new vendor with an opening balance has an open bill; edit has no opening balance", async ({ page }) => {
    const name = `We owe ${uniq()}`;
    await page.goto("/expenses/vendors/new");
    await label(page, /Display name/).fill(name);
    await label(page, "Amount owed").fill("300");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "$300.00").first()).toBeVisible();
    await page.goto(page.url().replace("?saved=1", "/edit"));
    await expect(page.getByRole("heading", { name: "Opening balance" })).toHaveCount(0);
  });

  test("AF-10 setup for a café starts with food and drink accounts", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await signUpAndConfirm(page, freshEmail("af10"));
    await label(page, "Business name").fill("Corner Café");
    await label(page, "Starter accounts for").selectOption({ label: "Restaurant, café or catering" });
    await expect(seen(page, /Adds 10 accounts to the basics, such as Food sales/)).toBeVisible();
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL("/");
    await page.goto("/accounting/accounts");
    await expect(page.getByRole("link", { name: "Food sales", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Tips owed to staff", exact: true })).toBeVisible();
    await ctx.close();
  });
});
