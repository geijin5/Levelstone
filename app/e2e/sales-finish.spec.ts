import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen } from "./fixtures";

// /replica-build, sales finishing: invoice drafts (S21 S27), tax-exempt customers (S18), and the
// invoice PDF with embedded open fonts.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newCustomer(page: Page, name: string, exempt?: { reason: string; number: string }) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  if (exempt) {
    await page.getByRole("checkbox", { name: /doesn’t pay sales tax/ }).check();
    await label(page, /Why they’re exempt/).selectOption({ label: exempt.reason });
    await label(page, "Certificate or permit number").fill(exempt.number);
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

async function startInvoice(page: Page, customer: string) {
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", customer);
  await pick(page, "Line 1 product or service", "Design hours");
  await label(page, "Line 1 quantity").fill("2");
}

test.describe("sales finishing", () => {
  test("SF-1 an invoice saved as a draft stays out of the books until it's finished, then can be sent", async ({ page }) => {
    const name = `Draft Co ${uniq()}`;
    const cid = await newCustomer(page, name);
    await startInvoice(page, name);
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    await expect(seen(page, /Draft invoice .* saved/)).toBeVisible();
    await expect(seen(page, "Nothing until it’s finished")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Receive payment" })).toHaveCount(0);
    await expectAccessible(page);
    // no Void on a draft, only Delete
    await page.getByRole("button", { name: /^More actions for/ }).click();
    await expect(page.getByRole("menuitem", { name: "Void" })).toHaveCount(0);
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
    await page.keyboard.press("Escape");

    // the customer owes nothing yet; the Drafts filter finds it
    await page.goto(`/sales/customers/${cid}`);
    await expect(seen(page, "$0.00").first()).toBeVisible();
    await page.goto("/sales?status=draft");
    await expect(page.getByRole("link", { name: new RegExp(`Invoice`) }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.locator(`a[href="/sales/invoices/${id}"]`).filter({ visible: true }).first()).toBeVisible();

    // finish it: now it's owed and can be sent
    await page.goto(`/sales/invoices/${id}`);
    await page.getByRole("link", { name: "Finish draft" }).click();
    await page.waitForURL(`/sales/invoices/${id}/edit`);
    await expect(page.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
    await expect(seen(page, "Not in your books yet")).toBeVisible();
    await expect(label(page, "Line 1 quantity")).toHaveValue("2");
    await page.getByRole("button", { name: "Finish invoice" }).click();
    await page.waitForURL(`/sales/invoices/${id}?saved=1`);
    await expect(seen(page, /It’s in your books, and reports include it/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Send/ })).toBeVisible();
    await page.goto(`/sales/customers/${cid}`);
    await expect(seen(page, "$250.00").first()).toBeVisible();
  });

  test("SF-2 a draft can be saved again as a draft, and deleted", async ({ page }) => {
    const name = `Redraft ${uniq()}`;
    await newCustomer(page, name);
    await startInvoice(page, name);
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    await page.goto(`/sales/invoices/${id}/edit`);
    await label(page, "Line 1 quantity").fill("3");
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(`/sales/invoices/${id}?saved=1`);
    await expect(seen(page, /Draft invoice .* saved/)).toBeVisible();
    await expect(seen(page, "$375.00").first()).toBeVisible();
    await page.getByRole("button", { name: /^More actions for/ }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: /^Delete/ }).last().click();
    await page.waitForURL(/\/sales(\?|$)/);
    await page.goto(`/sales/invoices/${id}`);
    await expect(seen(page, /couldn't find|not found|doesn't exist/i).first()).toBeVisible();
  });

  test("SF-3 a finished invoice's edit form has no Save draft", async ({ page }) => {
    const name = `Final ${uniq()}`;
    await newCustomer(page, name);
    await startInvoice(page, name);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
  });

  test("SF-4 a customer is marked tax-exempt with a reason; the invoice form says so", async ({ page }) => {
    const name = `Exempt ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await page.getByRole("checkbox", { name: /doesn’t pay sales tax/ }).check();
    await expectAccessible(page);
    // a reason is required
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Choose why this customer is exempt")).toBeVisible();
    await label(page, /Why they’re exempt/).selectOption({ label: "Buys to resell" });
    await label(page, "Certificate or permit number").fill("RS-2231");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    const cid = page.url().match(ID)![1];
    await page.getByRole("tab", { name: /Details/ }).click();
    await expect(seen(page, "Exempt: Buys to resell (RS-2231)")).toBeVisible();

    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", name);
    await expect(seen(page, "No sales tax. Exempt: Buys to resell (RS-2231)")).toBeVisible();

    // and back to taxable
    await page.goto(`/sales/customers/${cid}/edit`);
    await expect(page.getByRole("checkbox", { name: /doesn’t pay sales tax/ })).toBeChecked();
    await page.getByRole("checkbox", { name: /doesn’t pay sales tax/ }).uncheck();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.getByRole("tab", { name: /Details/ }).click();
    await expect(seen(page, "Taxable")).toBeVisible();
  });

  test("SF-5 the invoice PDF downloads for a customer whose name has accents and emoji", async ({ page }) => {
    const name = `Ćurić Жλ 🍰 ${uniq()}`;
    await newCustomer(page, name);
    await startInvoice(page, name);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    const res = await page.request.get(`/sales/pdf/${id}`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
    expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("SF-6 at 390px the new invoice form's three save buttons fit, and the exempt form fits", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/sales/invoices/new");
    await expect(page.getByRole("button", { name: "Save draft" })).toBeVisible();
    await expectNoSideScroll(page);
    await page.goto("/sales/customers/new");
    await page.getByRole("checkbox", { name: /doesn’t pay sales tax/ }).check();
    await expectNoSideScroll(page);
  });
});
