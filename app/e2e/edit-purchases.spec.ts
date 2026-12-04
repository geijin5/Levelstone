import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, label, seen } from "./fixtures";

// Edit after saving: bills (S30), expenses / checks / card charges (S32), vendor credits (S33).
test.use(asDemo);

const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;
const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newVendor(page: Page, name: string) {
  await page.goto("/expenses/vendors/new");
  await label(page, /Display name/).fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

async function newBill(page: Page, vendorId: string, no: string, amount: string) {
  await page.goto(`/expenses/bills/new?vendor=${vendorId}`);
  await label(page, "Bill no.").fill(no);
  await pick(page, "Category line 1", "Office supplies");
  await label(page, "Category line 1 amount").fill(amount);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

test.describe("edit after saving", () => {
  test("EDIT-H1 a bill: change the amount, add a line, save; the view and A/P follow", async ({ page }) => {
    const v = await newVendor(page, `Edit ${uniq()}`);
    const id = await newBill(page, v, `E-${uniq()}`, "100.00");
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/expenses/bills/${id}/edit`);
    await expectAccessible(page);
    await expect(label(page, "Category line 1 amount")).toHaveValue("100.00");
    await label(page, "Category line 1 amount").fill("80.00");
    await page.getByRole("button", { name: "Add category line" }).click();
    await pick(page, "Category line 2", "Rent");
    await label(page, "Category line 2 amount").fill("45.50");
    await expect(page.getByRole("button", { name: "Save and new" })).toHaveCount(0);
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/bills/${id}?saved=1`);
    await expect(page.getByRole("row", { name: /^Total/ }).or(page.getByRole("row", { name: /Balance due/ })).first()).toContainText("$125.50");
    await expect(page.getByRole("cell", { name: "Rent" }).first()).toBeVisible();
  });

  test("EDIT-E1 a partly paid bill: vendor locked, total can't go below what's paid", async ({ page }) => {
    const no = `P-${uniq()}`;
    const v = await newVendor(page, `Paid ${uniq()}`);
    const id = await newBill(page, v, no, "60.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await label(page, new RegExp(`^Payment for .*bill ${esc(no)},`)).fill("25.00");
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/\/expenses\/bill-payments\/|\/expenses\?/);
    await page.goto(`/expenses/bills/${id}/edit`);
    await expect(seen(page, "This bill is partly paid")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Vendor" })).toBeDisabled();
    await label(page, "Category line 1 amount").fill("20.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /\$25\.00 has already been paid/)).toBeVisible();
    await label(page, "Category line 1 amount").fill("25.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/bills/${id}?saved=1`);
    await expect(seen(page, "Paid").first()).toBeVisible();
  });

  test("EDIT-E2 an expense becomes a check with a number, then a card charge", async ({ page }) => {
    await page.goto("/expenses/expenses/new");
    await pick(page, "Category line 1", "Meals");
    await label(page, "Category line 1 amount").fill("31.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.getByRole("checkbox", { name: /Paid by check/ }).check();
    const no = String(Date.now()).slice(-6);
    await label(page, "Check no.").fill(no);
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/expenses/${id}?saved=1`);
    await expect(page.getByRole("heading", { name: `Check ${no}`, level: 1 })).toBeVisible();
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await label(page, "Paid from").selectOption({ label: "Business credit card (card)" });
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/expenses/${id}?saved=1`);
    await expect(page.getByRole("heading", { name: /^Card charge/, level: 1 })).toBeVisible();
  });

  test("EDIT-E3 an expense filed from a bank line: categories change, the account is locked", async ({ page }) => {
    await page.goto("/banking?tab=categorized", { waitUntil: "networkidle" });
    const link = page.getByRole("main").getByRole("link", { name: /^(Expense|Card charge|Check)( |,|$)/ }).filter({ visible: true }).first();
    await link.click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}$/);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await expect(seen(page, "This came from your bank statement")).toBeVisible();
    await expect(label(page, "Paid from")).toBeDisabled();
    await expectAccessible(page);
  });

  test("EDIT-E4 a vendor credit opens in its form and saves", async ({ page }) => {
    const v = await newVendor(page, `Credit ${uniq()}`);
    await page.goto(`/expenses/vendor-credits/new?vendor=${v}`);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("12.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/vendor-credits\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await label(page, "Category line 1 amount").fill("15.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/vendor-credits/${id}?saved=1`);
    await expect(seen(page, "$15.00").first()).toBeVisible();
  });

  test("EDIT-E5 Cancel goes back to the document unchanged; 390px fits", async ({ page }) => {
    const v = await newVendor(page, `Cancel ${uniq()}`);
    const id = await newBill(page, v, `C-${uniq()}`, "9.00");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/expenses/bills/${id}/edit`);
    await expectNoSideScroll(page);
    await label(page, "Category line 1 amount").fill("999.00");
    await page.getByRole("link", { name: "Cancel" }).click();
    await page.waitForURL(`/expenses/bills/${id}`);
    await expect(seen(page, "$9.00").first()).toBeVisible();
  });

  test("EDIT-N1 a void bill has no Edit, and its edit address says it's void", async ({ page }) => {
    const v = await newVendor(page, `Void ${uniq()}`);
    const id = await newBill(page, v, `V-${uniq()}`, "5.00");
    await page.getByRole("button", { name: /More actions for/ }).click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Void it" }).click();
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
    await page.goto(`/expenses/bills/${id}/edit`);
    await expect(seen(page, "This is void")).toBeVisible();
  });

  test.describe("reports only", () => {
    test.use(asViewer);
    test("EDIT-N2 no Edit button; the edit address says the role can't", async ({ page }) => {
      await page.goto("/expenses?type=bill", { waitUntil: "networkidle" });
      await page.getByRole("main").getByRole("link", { name: /^Bill(?! payment)/ }).filter({ visible: true }).first().click();
      await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}$/);
      await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
      await page.goto(page.url() + "/edit");
      await expect(seen(page, "Your role can't do this")).toBeVisible();
    });
  });
});
