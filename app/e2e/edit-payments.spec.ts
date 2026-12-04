import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, label, seen } from "./fixtures";

// Edit after saving: customer payments (S23), bill payments (S31) and bank deposits (S37).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newCustomer(page: Page, name: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

async function newInvoice(page: Page, customer: string) {
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", customer);
  await pick(page, "Line 1 product or service", "Design hours");
  await label(page, "Line 1 quantity").fill("1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

/** a $125 payment on one invoice; to Payments to deposit unless a bank is named */
async function receive(page: Page, customerId: string, invoiceId: string, to?: string) {
  await page.goto(`/sales/payments/new?customer=${customerId}&invoice=${invoiceId}`);
  if (to) await label(page, "Deposit to").selectOption({ label: to });
  else await label(page, "Deposit to").selectOption({ label: await page.getByLabel("Deposit to").locator("option", { hasText: /deposit/i }).first().innerText() });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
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

test.describe("edit payments and deposits", () => {
  test("EDIT-P1 a customer payment moves to another invoice; both invoices follow", async ({ page }) => {
    const name = `Move pay ${uniq()}`;
    const cid = await newCustomer(page, name);
    const a = await newInvoice(page, name);
    const b = await newInvoice(page, name);
    const p = await receive(page, cid, a, "Checking");
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/sales/payments/${p}/edit`);
    await expectAccessible(page);
    const rows = page.getByLabel(/^Payment on invoice/).filter({ visible: true });
    await expect(rows).toHaveCount(2);
    // the invoice this payment paid shows its 125.00; move it to the other one
    const firstPaid = (await rows.first().inputValue()) === "125.00";
    const [from, to] = firstPaid ? [rows.first(), rows.nth(1)] : [rows.nth(1), rows.first()];
    await expect(from).toHaveValue("125.00");
    await from.fill("0");
    await to.fill("125.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/sales/payments/${p}?saved=1`);
    await page.goto(`/sales/invoices/${a}`);
    await expect(seen(page, "$125.00").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
    await page.goto(`/sales/invoices/${b}`);
    await expect(seen(page, "Paid").first()).toBeVisible();
  });

  test("EDIT-P2 a payment in a deposit keeps its amount and account; the deposit swaps payments", async ({ page }) => {
    const name = `Dep edit ${uniq()}`;
    const cid = await newCustomer(page, name);
    const a = await newInvoice(page, name);
    const b = await newInvoice(page, name);
    const p1 = await receive(page, cid, a);
    const p2 = await receive(page, cid, b);
    await page.goto("/sales/deposits/new");
    const box = (n: number) => page.getByRole("checkbox", { name: new RegExp(`from ${esc(name)}, \\$125\\.00`) }).nth(n);
    await box(0).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/deposits\/[0-9a-f-]{36}\?saved=1/);
    const dep = page.url().match(ID)![1];
    // which payment went in: the one whose edit page says it's fixed
    await page.goto(`/sales/payments/${p1}/edit`);
    const inDeposit = await seen(page, "Amount, account and customer are fixed").isVisible();
    const kept = inDeposit ? p1 : p2;
    await page.goto(`/sales/payments/${kept}/edit`);
    await expect(seen(page, "Amount, account and customer are fixed")).toBeVisible();
    await expect(label(page, "Amount received")).toBeDisabled();
    await expect(label(page, "Deposit to")).toBeDisabled();
    // swap the deposit over to the other payment
    await page.goto(`/sales/deposits/${dep}/edit`);
    await expect(box(0)).toBeChecked();
    await box(0).uncheck();
    await box(1).check();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/sales/deposits/${dep}?saved=1`);
    await page.goto(`/sales/payments/${kept}/edit`);
    await expect(label(page, "Amount received")).toBeEnabled();
  });

  test("EDIT-P3 a bill payment splits across the vendor's bills; 390px fits", async ({ page }) => {
    const v = await newVendor(page, `Split ${uniq()}`);
    const na = `A-${uniq()}`, nb = `B-${uniq()}`;
    const a = await newBill(page, v, na, "60.00");
    const b = await newBill(page, v, nb, "40.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await page.getByRole("checkbox", { name: new RegExp(`bill ${esc(nb)},`) }).uncheck();
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/\/expenses\/bill-payments\/[0-9a-f-]{36}\?saved=1/);
    const p = page.url().match(ID)![1];
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/expenses/bill-payments/${p}/edit`);
    await expectAccessible(page);
    await label(page, `Payment on bill ${na}`).fill("20.00");
    await label(page, `Payment on bill ${nb}`).fill("40.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/expenses/bill-payments/${p}?saved=1`);
    await page.goto(`/expenses/bills/${a}`);
    await expect(seen(page, "$40.00").first()).toBeVisible();
    await page.goto(`/expenses/bills/${b}`);
    await expect(seen(page, "Paid").first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/expenses/bill-payments/${p}/edit`);
    await expectNoSideScroll(page);
    // too much on one bill is caught before saving
    await label(page, `Payment on bill ${nb}`).fill("90.00");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /only has \$40\.00 left/)).toBeVisible();
  });

  test.describe("reports only", () => {
    test.use(asViewer);
    test("EDIT-P4 the payment, bill payment and deposit edit addresses say the role can't", async ({ page }) => {
      for (const path of ["/sales/payments", "/sales/deposits", "/expenses/bill-payments"]) {
        await page.goto(`${path}/00000000-0000-4000-8000-000000000000/edit`);
        await expect(seen(page, "Your role can't do this")).toBeVisible();
      }
    });
  });
});
