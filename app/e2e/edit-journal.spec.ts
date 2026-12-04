import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, label, seen } from "./fixtures";

// Edit after saving, the last of it: journal entries (S35), transfers (S36), and money in from a
// bank line (card credits, bank deposits split by category); plus the reconciled notice on a view (F10).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NL = String.fromCharCode(10);
const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
const daysAgo = (n: number) => mdy(new Date(Date.now() - n * 86400000));
const visible = (page: Page, t: string | RegExp) => page.getByText(t, { exact: typeof t === "string" }).filter({ visible: true });

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}
/** journal lines list accounts by number and name ("6060 Rent Expense") */
async function pickAccount(page: Page, combo: string, name: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(name);
  await page.getByRole("option", { name: new RegExp(`^([0-9]+ )?${esc(name)}`) }).first().click();
}

test.describe("edit journal entries, transfers and money in", () => {
  test("EDIT-J1 a journal entry is re-split and re-dated; the view shows the new lines", async ({ page }) => {
    const memo = `Re-split ${uniq()}`;
    await page.goto("/accounting/journal-entries/new");
    await pickAccount(page, "Line 1 account", "Rent");
    await label(page, "Line 1 debit").fill("80.00");
    await pickAccount(page, "Line 2 account", "Checking");
    await expect(label(page, "Line 2 credit")).toHaveValue("80.00");
    await label(page, "Memo").fill(memo);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/journal-entries\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];

    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/accounting/journal-entries/${id}/edit`);
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
    await expect(label(page, "Line 1 debit")).toHaveValue("80.00");
    await expectAccessible(page);
    // move 30.00 of the rent to office supplies, on the spare line
    await label(page, "Line 1 debit").fill("50.00");
    await pickAccount(page, "Line 3 account", "Office supplies");
    await label(page, "Line 3 debit").fill("30.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/accounting/journal-entries/${id}?saved=1`);
    const table = page.getByRole("table").filter({ visible: true });
    await expect(table.getByRole("row").filter({ hasText: "Office supplies" })).toContainText("$30.00");
    await expect(table.getByRole("row").filter({ hasText: "Rent" })).toContainText("$50.00");

    // unbalanced is refused, and says by how much
    await page.goto(`/accounting/journal-entries/${id}/edit`);
    await label(page, "Line 3 debit").fill("31.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /off by 1\.00/)).toBeVisible();
  });

  test("EDIT-J2 a transfer changes amount and account; 390px fits", async ({ page }) => {
    await page.goto("/accounting/transfers/new");
    await label(page, "From").selectOption({ label: "Checking" });
    await label(page, "To").selectOption({ label: "Savings" });
    await label(page, "Amount").fill("45.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/transfers\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/accounting/transfers/${id}/edit`);
    await expectAccessible(page);
    await label(page, "Amount").fill("60.00");
    await label(page, "To").selectOption({ label: "Business credit card" });
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/accounting/transfers/${id}?saved=1`);
    await expect(visible(page, /Checking to Business credit card/)).toBeVisible();
    await expect(seen(page, "$60.00").first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/accounting/transfers/${id}/edit`);
    await expectNoSideScroll(page);
  });

  test("EDIT-J3 a card credit from a bank line is re-split by category; its total follows the bank", async ({ page }) => {
    const tag = uniq();
    await page.goto("/banking/upload", { waitUntil: "networkidle" });
    await label(page, "Account").filter({ has: page.locator("option") }).selectOption({ label: "Business credit card (card)" });
    const csv = ["Date,Description,Amount", `${daysAgo(2)},SHOP ${tag},-70.00`, `${daysAgo(1)},RETURN ${tag},35.00`].join(NL);
    await page.locator('input[type="file"]').setInputFiles({ name: `c-${tag}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /^Import \d+ lines?$/ }).click();
    const review = (await page.getByRole("link", { name: "Review transactions" }).getAttribute("href"))!;
    await page.goto(`${review}&q=RETURN ${tag}`);
    await page.getByRole("button", { name: new RegExp(`^(Review|Add|Match|Exclude): RETURN ${tag},`) }).click();
    await page.getByRole("group", { name: "How to file this line" }).getByRole("button", { name: "Add as a credit" }).click();
    await pick(page, "Category 1", "Office supplies");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, /added/)).toBeVisible();
    await page.goto(`${review}&tab=categorized&q=RETURN ${tag}`);
    await page.getByRole("link", { name: "Card credit", exact: true }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}$/);
    const id = page.url().match(ID)![1];

    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/expenses/expenses/${id}/edit`);
    await expect(page.getByRole("heading", { name: "Card credit" })).toBeVisible();
    await expect(seen(page, "This came from your bank statement")).toBeVisible();
    await expect(label(page, "Credited to")).toBeDisabled();
    await expectAccessible(page);
    // over the bank line's amount: refused, and says what it must be
    await label(page, "Category line 1 amount").fill("40.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /must add up to 35\.00, the amount on the bank line/)).toBeVisible();
    // split it: 20 back to supplies, 15 to meals
    await label(page, "Category line 1 amount").fill("20.00");
    await page.getByRole("button", { name: "Add category line" }).click();
    await pick(page, "Category line 2", "Meals");
    await label(page, "Category line 2 amount").fill("15.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/expenses/${id}?saved=1`);
    await expect(visible(page, "Meals")).toBeVisible();
  });

  test("EDIT-J4 a reconciled entry says so on its page; its edit form keeps the date and that bank's lines", async ({ page }) => {
    const name = `Recd ${uniq()}`;
    // a new bank account's opening balance is a journal entry; reconcile it
    await page.goto("/accounting/accounts/new");
    await label(page, "Account type").selectOption({ label: "Bank" });
    await label(page, "Detail type").selectOption("Savings");
    await label(page, "Name").fill(name);
    await label(page, /^Balance$/).fill("400.00");
    await label(page, "As of").fill(daysAgo(10));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/accounting\/accounts\?saved=/);
    await page.goto("/reconcile", { waitUntil: "networkidle" });
    await page.getByLabel("Account", { exact: true }).selectOption({ label: name });
    await label(page, "Statement ending date").fill(daysAgo(1));
    await label(page, "Ending balance").fill("400.00");
    await page.getByRole("button", { name: "Start reconciling" }).click();
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    await page.getByRole("checkbox", { name: /^Journal entry, .*in \$400\.00$/ }).check();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeAttached();
    await page.getByRole("button", { name: "Finish now" }).click();
    await page.waitForURL(/\/report\?finished=1$/);

    // open the entry from the account's register
    await page.goto("/accounting/accounts");
    await page.getByRole("link", { name, exact: true }).first().click();
    await page.getByRole("link", { name: "Journal entry" }).filter({ visible: true }).first().click();
    await page.waitForURL(/\/accounting\/journal-entries\/[0-9a-f-]{36}$/);
    await expect(seen(page, `Reconciled on ${name}`)).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await expect(seen(page, "Part of this entry is fixed")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Date" }).or(label(page, "Date")).first()).toBeDisabled();
    // moving the bank line's amount is refused with the reason
    // both sides down to 390.00: balanced, but the reconciled bank's side has moved
    const [bankRow, otherRow] = (await label(page, "Line 1 debit").inputValue()) === "400.00" ? ["Line 1", "Line 2"] : ["Line 2", "Line 1"];
    await label(page, `${bankRow} debit`).fill("390.00");
    await label(page, `${otherRow} credit`).fill("390.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, new RegExp(`lines on ${esc(name)} must still come to 400\\.00 in debits, because it's reconciled`))).toBeVisible();
  });

  test.describe("reports only", () => {
    test.use(asViewer);
    test("EDIT-J5 the journal entry and transfer edit addresses say the role can't", async ({ page }) => {
      for (const path of ["/accounting/journal-entries", "/accounting/transfers"]) {
        await page.goto(`${path}/00000000-0000-4000-8000-000000000000/edit`);
        await expect(seen(page, "Your role can't do this")).toBeVisible();
      }
    });
  });
});
