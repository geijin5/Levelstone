import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen, freshEmail, lastEmail, USERS } from "./fixtures";

// M3 sales: customers (S17 S18), products (S19 S20), invoice edit and send (S21), the customer
// view (S22), sales receipt (S25), credit memo (S26), bank deposit (S37) and sales filters (S27).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-5);

async function pick(page: Page, combo: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: combo }).click();
  if (typeof option === "string") await page.keyboard.type(option);
  await page.getByRole("option", { name: typeof option === "string" ? new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`) : option }).first().click();
}

async function newCustomer(page: Page, name: string, email?: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  if (email) await label(page, /^Email/).fill(email);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/customers\/([0-9a-f-]{36})/)![1];
}

async function newInvoice(page: Page, customer: string, qty = "2") {
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", customer);
  await pick(page, "Line 1 product or service", "Design hours");
  await label(page, "Line 1 quantity").fill(qty);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/invoices\/([0-9a-f-]{36})/)![1];
}

test.describe("customers", () => {
  test("M3-C1 add a customer with a long accented name, see it, edit it", async ({ page }) => {
    const name = `Société Générale de Boulangerie Artisanale ${uniq()} — Sud`.slice(0, 60);
    const id = await newCustomer(page, name, freshEmail("cust"));
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(seen(page, `${name} saved`)).toBeVisible();
    await expect(page.getByRole("tab", { name: /Transactions/ })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("tab", { name: "Details" }).click();
    await page.getByRole("link", { name: "Edit details" }).click();
    await label(page, "Phone").fill("512-555-0199");
    await label(page, "City").fill("Austin");
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(`**/sales/customers/${id}?saved=1`);
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(seen(page, "512-555-0199")).toBeVisible();
    await page.goto("/sales/customers");
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  });

  test("M3-C2 a duplicate display name and a bad email are refused on the field", async ({ page }) => {
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill("Harbor Dental");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(seen(page, /already has that display name/)).toBeVisible();
    await label(page, /Display name/).fill(`Fresh ${uniq()}`);
    await label(page, /^Email/).fill("not an email");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(seen(page, /isn't a valid email/)).toBeVisible();
    await expect(page).toHaveURL(/customers\/new/);
  });

  test("M3-C3 a customer who owes money can't be made inactive", async ({ page }) => {
    const name = `Owes ${uniq()}`;
    const id = await newCustomer(page, name);
    await newInvoice(page, name);
    await page.goto(`/sales/customers/${id}`);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Make inactive" }).click();
    await expect(seen(page, /still owes you money/)).toBeVisible();
  });

  test("M3-C4 another company's customer is invisible", async ({ browser, page }) => {
    const id = await newCustomer(page, `Private ${uniq()}`);
    const other = await browser.newContext({ storageState: USERS.second.state });
    const p2 = await other.newPage();
    await p2.goto(`/sales/customers/${id}`);
    await expect(p2.getByRole("heading", { name: "This page could not be found" })).toBeVisible();
    await other.close();
  });
});

test.describe("products and services", () => {
  test("M3-P1 add a service with a price; it fills the rate on an invoice line", async ({ page }) => {
    const name = `Site visit ${uniq()}`;
    await page.goto("/sales/products/new");
    await label(page, /^Name/).fill(name);
    await label(page, "Price").fill("180");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/products\?saved=/);
    await expect(seen(page, `${name} saved`)).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("$180.00");
    await page.goto("/sales/invoices/new");
    await pick(page, "Line 1 product or service", name);
    await expect(label(page, "Line 1 rate")).toHaveValue("180.00");
  });

  test("M3-P2 make a product inactive and find it under Show inactive", async ({ page }) => {
    const name = `Old thing ${uniq()}`;
    await page.goto("/sales/products/new");
    await label(page, /^Name/).fill(name);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/products\?saved=/);
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Make inactive" }).click();
    await expect(page.getByRole("link", { name, exact: true })).toBeHidden();
    await page.getByRole("link", { name: "Show inactive" }).click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Inactive");
  });
});

test.describe("invoice edit, send and the customer view", () => {
  test("M3-I1 edit a saved invoice; the total follows", async ({ page }) => {
    const name = `Edit me ${uniq()}`;
    await newCustomer(page, name);
    const id = await newInvoice(page, name, "2");
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`**/sales/invoices/${id}/edit`);
    await expect(label(page, "Line 1 quantity")).toHaveValue("2");
    await label(page, "Line 1 quantity").fill("5");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`**/sales/invoices/${id}?saved=1`);
    await expect(seen(page, "$625.00")).toBeVisible();
  });

  test("M3-I2 send: email with link and PDF; the customer sees it; Viewed; a resend retires the old link", async ({ page, browser }) => {
    const email = freshEmail("billto");
    const name = `Sends ${uniq()}`;
    await newCustomer(page, name, email);
    const id = await newInvoice(page, name, "3");
    await page.getByRole("button", { name: "Send" }).click();
    const dialog = page.getByRole("dialog", { name: "Email this invoice" });
    await expect(dialog.getByLabel(/^To/)).toHaveValue(email);
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    const m = (await lastEmail(email)) as Awaited<ReturnType<typeof lastEmail>> & { attachments: { contentType: string; bytes: number }[] };
    expect(m.attachments[0].contentType).toBe("application/pdf");
    expect(m.attachments[0].bytes).toBeGreaterThan(1000);
    const link = m.links.find((l) => l.includes("/pay/"))!;

    // the customer: no login
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } }); // a stranger: no session
    const cp = await anon.newPage();
    for (const width of [1440, 390]) {
      await cp.setViewportSize({ width, height: 900 });
      await cp.goto(link);
      await expect(cp.getByRole("heading", { name: /^Invoice \d+/ })).toBeVisible();
      await expect(cp.getByText("$375.00").first()).toBeVisible();
      await expectNoSideScroll(cp);
      await expectAccessible(cp);
    }
    const pdf = await cp.request.get(`${link}/pdf`);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");

    // the invoice was open on the owner's screen all along, and catches up by itself
    await expect(seen(page, "Viewed")).toBeVisible({ timeout: 40_000 });
    await expect(seen(page, /Opened by the customer .* at \d+:\d\d [AP]M/)).toBeVisible();
    await page.goto("/sales");
    await expect(page.getByRole("row").filter({ has: page.locator(`a[href="/sales/invoices/${id}"]`) }).getByText("Viewed")).toBeVisible();
    await page.goto(`/sales/invoices/${id}`);

    await page.getByRole("button", { name: "Send again" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    await cp.goto(link);
    await expect(cp.getByRole("heading", { name: "This link doesn’t work anymore" })).toBeVisible();
    await anon.close();
  });

  test("M3-I3 the owner previewing the link doesn't mark it viewed; PDF download works", async ({ page }) => {
    const email = freshEmail("preview");
    const name = `Preview ${uniq()}`;
    await newCustomer(page, name, email);
    const id = await newInvoice(page, name);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    const link = (await lastEmail(email)).links.find((l) => l.includes("/pay/"))!;
    await page.goto(link);
    await expect(seen(page, "You're previewing this as the sender")).toBeVisible();
    await page.goto(`/sales/invoices/${id}`);
    await expect(seen(page, /Opened/)).toBeHidden();
    const pdf = await page.request.get(`/sales/pdf/${id}`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
  });

  test("M3-I4 an unknown link shows a plain message, not an error", async ({ browser }) => {
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } }); // a stranger: no session
    const p = await anon.newPage();
    await p.goto(`/pay/${"x".repeat(43)}`);
    await expect(p.getByRole("heading", { name: "This link doesn’t work anymore" })).toBeVisible();
    await anon.close();
  });
});

test.describe("receipts, credits and deposits", () => {
  test("M3-R1 a sales receipt waits in Payments to deposit; a bank deposit takes it to Checking", async ({ page }) => {
    const name = `Walk-in ${uniq()}`;
    await newCustomer(page, name);
    await page.goto("/sales/receipts/new");
    await pick(page, "Customer", name);
    await expect(label(page, /Deposit to/)).toContainText("deposit later");
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Reference no.").fill("CHK 2041");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/receipts\/[0-9a-f-]{36}\?saved=1/);
    const receipt = page.url().match(/receipts\/([0-9a-f-]{36})/)![1];
    await expect(seen(page, "Not deposited")).toBeVisible();

    await page.goto("/sales/deposits/new");
    await expectAccessible(page);
    const box = page.getByRole("checkbox", { name: new RegExp(`from ${name}`) });
    await box.check();
    await expect(seen(page, /1 of \d+ selected/)).toBeVisible();
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/deposits\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("heading", { name: "Deposit", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Sales receipt/ })).toBeVisible();
    await page.goto(`/sales/receipts/${receipt}`);
    await expect(seen(page, "Deposited")).toBeVisible();
  });

  test("M3-R2 a deposit with nothing ticked is refused with a message", async ({ page }) => {
    await page.goto("/sales/deposits/new");
    const save = page.getByRole("button", { name: "Save" });
    if (await save.isDisabled()) return; // nothing waiting at all: the button says so by being off
    await save.click();
    await expect(seen(page, /Tick the payments/)).toBeVisible();
  });

  test("M3-CM1 a credit memo lowers the customer's open invoice", async ({ page }) => {
    const name = `Credit ${uniq()}`;
    const cid = await newCustomer(page, name);
    const inv = await newInvoice(page, name, "2"); // $250
    await page.goto(`/sales/credit-memos/new?customer=${cid}`);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 rate").fill("100");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/credit-memos\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "Fully applied")).toBeVisible();
    await page.goto(`/sales/invoices/${inv}`);
    await expect(page.getByRole("link", { name: /Credit memo/ })).toBeVisible();
    await expect(seen(page, "$150.00")).toBeVisible();
  });
});

test.describe("sales list filters (S27)", () => {
  test("M3-F1 filter by type, dates and customer; clear", async ({ page }) => {
    await page.goto("/sales");
    await label(page, "Type").selectOption({ label: "Sales receipts" });
    await page.getByRole("button", { name: "Apply" }).click();
    await page.waitForURL(/type=sales_receipt/);
    const types = await page.locator("tbody tr:visible td:nth-child(2)").allTextContents();
    expect(types.every((t) => t === "Sales receipt")).toBe(true);
    await page.getByRole("textbox", { name: "From", exact: true }).fill("2001-01-01");
    await page.getByRole("textbox", { name: "To", exact: true }).fill("2001-01-31");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(seen(page, "Nothing matches this filter")).toBeVisible();
    await page.getByRole("link", { name: "Clear" }).click();
    await page.waitForURL(/\/sales$/);
  });
});

test.describe("new screens at both widths", () => {
  const SCREENS = [["S18", "/sales/customers/new"], ["S19", "/sales/products"], ["S20", "/sales/products/new"], ["S25", "/sales/receipts/new"], ["S26", "/sales/credit-memos/new"], ["S37", "/sales/deposits/new"]] as const;
  for (const [id, url] of SCREENS) {
    for (const width of [1440, 390]) {
      test(`A11Y-${id}@${width} ${url}`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.goto(url);
        await expect(page.getByRole("main")).toHaveCount(1);
        await page.waitForLoadState("networkidle");
        await expectNoSideScroll(page);
        await expectAccessible(page);
      });
    }
  }
});
