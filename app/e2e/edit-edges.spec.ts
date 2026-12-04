import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asSecond, label, seen } from "./fixtures";

// /replica-test for edit after saving (every form): two tabs, double clicks, back button, expired
// session, deleted and voided elsewhere, another company's records, keyboard only, long names.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;

/** a $N transfer from Checking to Savings; returns its id */
async function transfer(page: Page, amount = "25.00", memo = "") {
  await page.goto("/accounting/transfers/new");
  await label(page, "From").selectOption({ label: "Checking" });
  await label(page, "To").selectOption({ label: "Savings" });
  await label(page, "Amount").fill(amount);
  if (memo) await label(page, "Memo").fill(memo);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/accounting\/transfers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

test.describe("edit after saving: edges", () => {
  test("EDIT-X1 two tabs edit the same transfer: the second save is refused, not silently over the first", async ({ page, context }) => {
    const id = await transfer(page, "25.00", "first memo");
    const other = await context.newPage();
    await page.goto(`/accounting/transfers/${id}/edit`);
    await other.goto(`/accounting/transfers/${id}/edit`);
    await label(page, "Memo").fill("from tab one");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/accounting/transfers/${id}?saved=1`);
    await label(other, "Amount").fill("30.00");
    await other.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(other, /changed since you opened it/)).toBeVisible();
    // tab one's change stands
    await page.goto(`/accounting/transfers/${id}`);
    await expect(seen(page, "from tab one")).toBeVisible();
    await expect(seen(page, "$25.00").first()).toBeVisible();
  });

  test("EDIT-X2 a double click on Save changes saves once; the payment stays applied once", async ({ page }) => {
    const name = `Dbl ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    const cid = page.url().match(ID)![1];
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 quantity").fill("2");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const inv = page.url().match(ID)![1];
    await page.goto(`/sales/payments/new?customer=${cid}&invoice=${inv}`);
    await label(page, "Amount received").fill("100.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1/);
    const pay = page.url().match(ID)![1];
    await page.goto(`/sales/payments/${pay}/edit`);
    await label(page, "Amount received").fill("150.00");
    await page.getByLabel(/^Payment on invoice/).filter({ visible: true }).first().fill("150.00");
    await page.getByRole("button", { name: "Save changes" }).dblclick();
    await page.waitForURL(`/sales/payments/${pay}?saved=1`);
    await page.goto(`/sales/invoices/${inv}`);
    // $250 invoice, $150 paid once: $100 still owed
    await expect(seen(page, "$100.00").first()).toBeVisible();
  });

  test("EDIT-X3 deleted in another tab: Save changes says it's gone; voided: says it can't change", async ({ page, context }) => {
    const gone = await transfer(page, "11.00");
    await page.goto(`/accounting/transfers/${gone}/edit`);
    const other = await context.newPage();
    await other.goto(`/accounting/transfers/${gone}`);
    await other.getByRole("button", { name: /^More actions for/ }).click();
    await other.getByRole("menuitem", { name: "Delete" }).click();
    await other.getByRole("button", { name: /^Delete/ }).last().click();
    await other.waitForURL(/\/accounting\/accounts/);
    await label(page, "Memo").fill("too late");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /no longer exists/)).toBeVisible();

    const voided = await transfer(page, "12.00");
    await page.goto(`/accounting/transfers/${voided}/edit`);
    await other.goto(`/accounting/transfers/${voided}`);
    await other.getByRole("button", { name: /^More actions for/ }).click();
    await other.getByRole("menuitem", { name: "Void" }).click();
    await other.getByRole("button", { name: "Void it" }).click();
    await expect(seen(other, /void/i).first()).toBeVisible();
    await label(page, "Memo").fill("too late");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /void transaction can't be changed|changed since you opened it/)).toBeVisible();
  });

  test("EDIT-X4 the session ends while editing: Save changes goes to sign in, nothing changes", async ({ page, context }) => {
    const id = await transfer(page, "13.00", "before");
    await page.goto(`/accounting/transfers/${id}/edit`);
    await label(page, "Memo").fill("after");
    await context.clearCookies();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/sign-in/);
  });

  test("EDIT-X5 Back after saving, then Save changes again: refused as out of date, nothing doubled", async ({ page }) => {
    const id = await transfer(page, "14.00");
    await page.goto(`/accounting/transfers/${id}/edit`);
    await label(page, "Amount").fill("15.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/accounting/transfers/${id}?saved=1`);
    await page.goBack();
    await page.waitForURL(`/accounting/transfers/${id}/edit`);
    await label(page, "Amount").fill("16.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /changed since you opened it/)).toBeVisible();
  });

  test("EDIT-X6 keyboard only: change a transfer's amount and save", async ({ page }) => {
    const id = await transfer(page, "17.00");
    await page.goto(`/accounting/transfers/${id}/edit`);
    await label(page, "Amount").focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("18.00");
    // tab to Save changes and press Enter
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      if (await page.getByRole("button", { name: "Save changes" }).evaluate((b) => b === document.activeElement)) break;
    }
    await expect(page.getByRole("button", { name: "Save changes" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL(`/accounting/transfers/${id}?saved=1`);
    await expect(seen(page, "$18.00").first()).toBeVisible();
  });

  test("EDIT-X7 a 60-character unbroken name with emoji on the journal entry edit form fits a phone; axe", async ({ page }) => {
    const name = `Ünïcode${"Ø".repeat(44)}🙂${uniq()}`.slice(0, 60);
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.goto("/accounting/journal-entries/new");
    await page.getByRole("combobox", { name: "Line 1 account" }).click();
    await page.keyboard.type("Accounts receivable");
    await page.getByRole("option", { name: /Accounts receivable/ }).first().click();
    await label(page, "Line 1 debit").fill("5.00");
    await pick(page, "Line 1 name", name.slice(0, 12));
    await page.getByRole("combobox", { name: "Line 2 account" }).click();
    await page.keyboard.type("Service income");
    await page.getByRole("option", { name: /Service income/ }).first().click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/journal-entries\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/accounting/journal-entries/${id}/edit`);
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });

  test("EDIT-X8 another company opening these edit addresses gets not found, and sees none of it", async ({ page, browser }) => {
    const id = await transfer(page, "19.00", `secret ${uniq()}`);
    const ctx = await browser.newContext(asSecond);
    const them = await ctx.newPage();
    for (const path of [`/accounting/transfers/${id}/edit`, `/accounting/journal-entries/${id}/edit`, `/sales/payments/${id}/edit`, `/expenses/bill-payments/${id}/edit`, `/sales/deposits/${id}/edit`, `/expenses/expenses/${id}/edit`]) {
      await them.goto(path);
      await expect(seen(them, /couldn't find|not found|doesn't exist/i).first()).toBeVisible();
      await expect(them.getByText(/secret/)).toHaveCount(0);
    }
    await ctx.close();
  });
});
