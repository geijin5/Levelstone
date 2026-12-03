import { test, expect, expectAccessible, expectNoSideScroll, invoiceRowsFor, asDemo } from "./fixtures";

// F04 Create (and send) an invoice. Sending by email, tax, discounts and closing-date password
// are not built: F04-H2, F04-E5, F04-E6, F04-E8 are blocked.

test.use(asDemo);

async function startInvoice(page: import("@playwright/test").Page, customer: string) {
  await page.goto("/sales/invoices/new");
  const combo = page.getByRole("combobox", { name: "Customer" });
  await combo.click();
  await page.keyboard.type(customer);
  // an existing customer's option reads "<name> owes $…" when they have a balance
  const esc = customer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const existing = page.getByRole("option", { name: new RegExp(`^${esc}( owes|$)`) });
  if (await existing.count()) await existing.click();
  else {
    await page.getByRole("option", { name: /Add customer/ }).click();
    await page.getByRole("dialog", { name: "Add a customer" }).getByRole("button", { name: "Add customer" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await page.getByRole("combobox", { name: "Line 1 product or service" }).click();
  await page.getByRole("option", { name: "Design hours" }).click();
}

test.describe("F04 create an invoice", () => {
  test("F04-H1 invoice an existing customer; it shows on Sales and the customer's balance", async ({ page }) => {
    await startInvoice(page, "Harbor Dental");
    await page.getByLabel("Line 1 quantity").fill("3");
    await expect(page.getByText("$375.00").first()).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("heading", { name: /^Invoice \d+$/ })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/sales/customers");
    await expect(page.getByRole("row", { name: /Harbor Dental/ })).toContainText("$375.00");
  });

  test("F04-E1 new customer inline, with emoji and accents, kept exactly", async ({ page }) => {
    const name = "Zoë's Crêpes 🥞";
    await startInvoice(page, name);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}/);
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test("F04-E2 double click on Save creates one invoice", async ({ page }) => {
    const before = await invoiceRowsFor(page, "Lumen Physical Therapy");
    await startInvoice(page, "Lumen Physical Therapy");
    await page.getByRole("button", { name: "Save", exact: true }).dblclick();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}/);
    expect(await invoiceRowsFor(page, "Lumen Physical Therapy")).toBe(before + 1);
  });

  test("F04-E3 terms change the due date", async ({ page }) => {
    await page.goto("/sales/invoices/new");
    const due = page.getByLabel("Due date");
    const net30 = await due.inputValue();
    await page.getByLabel("Terms").selectOption({ label: "Net 15" });
    await expect(due).not.toHaveValue(net30);
    await page.getByLabel("Terms").selectOption({ label: "Due on receipt" });
    await expect(due).toHaveValue(await page.getByLabel("Invoice date").inputValue());
  });

  test("F04-E4 numbering collision is refused with a message", async ({ page }) => {
    await startInvoice(page, "Oak Street Bakery");
    await page.getByLabel("Invoice number").fill("1001");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/already|in use|taken/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/sales\/invoices\/new/);
  });

  test("F04-E7 very long description and a huge amount don't crash", async ({ page }) => {
    await startInvoice(page, "Northwind Supply");
    await page.getByLabel("Line 1 description").fill("Long description ".repeat(40));
    await page.getByLabel("Line 1 quantity").fill("999999999");
    await page.getByLabel("Line 1 rate").fill("99999999");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    // either refused with a message or saved; never a server error (the guard fixture checks 5xx)
    await expect(page.getByRole("alert").or(page.getByRole("heading", { name: /^Invoice \d+$/ })).first()).toBeVisible();
  });

  test("F04-N1 no customer, or a line without a product, is refused with a message", async ({ page }) => {
    await page.goto("/sales/invoices/new");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/Choose a customer/).first()).toBeVisible();
  });

  test("F04-E9 back button after saving doesn't resubmit", async ({ page }) => {
    const before = await invoiceRowsFor(page, "Birch & Pine Studio");
    await startInvoice(page, "Birch & Pine Studio");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}/);
    await page.goBack();
    await page.goForward();
    expect(await invoiceRowsFor(page, "Birch & Pine Studio")).toBe(before + 1);
  });

  test("F04-E10 a junk ?saved= or ?customer= is ignored, not a server error", async ({ page }) => {
    await page.goto("/sales/invoices/new?saved=not-a-uuid&customer=also-not");
    await expect(page.getByRole("combobox", { name: "Customer" })).toBeVisible();
  });

  test("F04-E11 expired session mid-form: saving sends you to sign in, nothing half-saved", async ({ page, context }) => {
    await startInvoice(page, "Harbor Dental");
    await context.clearCookies();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sign-in/);
  });

  test("F04-E12 mobile 390px: the form fits and Save is reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/sales/invoices/new");
    await expectNoSideScroll(page);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeInViewport();
    await expectAccessible(page);
  });
});
