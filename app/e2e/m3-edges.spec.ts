import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, freshEmail, lastEmail, USERS } from "./fixtures";

// /replica-test on M3: edge and negative cases for F04 (send, edit), F06 (deposit), F18 (credit memo),
// customers, receipts and the sales filters. Happy paths are in m3-sales.spec.ts.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-5);
const OUTBOX = path.resolve("e2e", ".outbox");
const emailsTo = (to: string) =>
  fs.readdirSync(OUTBOX).filter((f) => f.endsWith(".json")).filter((f) => JSON.parse(fs.readFileSync(path.join(OUTBOX, f), "utf8")).to === to).length;

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`) }).first().click();
}

async function newCustomer(page: Page, name: string, email?: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  if (email) await label(page, /^Email/).fill(email);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/customers\/([0-9a-f-]{36})/)![1];
}

async function newInvoice(page: Page, customer: string, qty = "2", description?: string) {
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", customer);
  await pick(page, "Line 1 product or service", "Design hours");
  await label(page, "Line 1 quantity").fill(qty);
  if (description) await label(page, "Line 1 description").fill(description);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/invoices\/([0-9a-f-]{36})/)![1];
}

async function voidIt(page: Page) {
  await page.getByRole("button", { name: /More actions for/ }).click();
  await page.getByRole("menuitem", { name: "Void" }).click();
  await page.getByRole("button", { name: "Void it" }).click();
  await expect(seen(page, / is void$/)).toBeVisible();
}

async function newReceipt(page: Page, customer: string) {
  await page.goto("/sales/receipts/new");
  await pick(page, "Customer", customer);
  await pick(page, "Line 1 product or service", "Design hours");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/receipts\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/receipts\/([0-9a-f-]{36})/)![1];
}

test.describe("F04 send and edit", () => {
  test("F04-E13 To: empty and malformed are refused; two addresses get one copy each", async ({ page }) => {
    const name = `Two inboxes ${uniq()}`;
    await newCustomer(page, name);
    await newInvoice(page, name);
    await page.getByRole("button", { name: "Send" }).click();
    const dialog = page.getByRole("dialog", { name: "Email this invoice" });
    await dialog.getByLabel(/^To/).fill("");
    await dialog.getByRole("button", { name: "Send" }).click();
    await expect(dialog.getByText("Enter at least one email")).toBeVisible();
    await dialog.getByLabel(/^To/).fill("someone@, nope");
    await dialog.getByRole("button", { name: "Send" }).click();
    await expect(dialog.getByText(/valid email|isn.t an email/i)).toBeVisible();
    const a = freshEmail("first"), b = freshEmail("second");
    await dialog.getByLabel(/^To/).fill(`${a}, ${b}`);
    await dialog.getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${a}, ${b}`)).toBeVisible();
    expect(emailsTo(a)).toBe(1);
    expect(emailsTo(b)).toBe(1);
  });

  test("F04-E14 double click Send: one email", async ({ page }) => {
    const email = freshEmail("dbl");
    const name = `Double send ${uniq()}`;
    await newCustomer(page, name, email);
    await newInvoice(page, name);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).dblclick();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    await lastEmail(email);
    await page.waitForTimeout(500);
    expect(emailsTo(email)).toBe(1);
  });

  test("F04-E15 emoji and accents in names and lines: view, customer view and PDF all work", async ({ page, browser }) => {
    const email = freshEmail("emoji");
    const name = `Café Zoë 🌮 ${uniq()}`;
    await newCustomer(page, name, email);
    const id = await newInvoice(page, name, "1", "Mise en place — crème brûlée 🍮");
    await expect(seen(page, "Mise en place — crème brûlée 🍮")).toBeVisible();
    const pdf = await page.request.get(`/sales/pdf/${id}`);
    expect(pdf.status()).toBe(200);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    const link = (await lastEmail(email)).links.find((l) => l.includes("/pay/"))!;
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const cp = await anon.newPage();
    await cp.goto(link);
    await expect(cp.getByText(name).first()).toBeVisible();
    await expect(cp.getByText("Mise en place — crème brûlée 🍮").first()).toBeVisible();
    expect((await cp.request.get(`${link}/pdf`)).status()).toBe(200);
    await anon.close();
  });

  test("F04-E16 an edit can't take the total below what's paid; the customer is fixed once paid", async ({ page }) => {
    const name = `Paid part ${uniq()}`;
    const cid = await newCustomer(page, name);
    const inv = await newInvoice(page, name, "2"); // $250
    await page.goto(`/sales/payments/new?customer=${cid}&invoice=${inv}`);
    await label(page, "Amount received").fill("200");
    await label(page, "Amount received").press("Tab");
    await label(page, "Deposit to").selectOption({ label: "Checking" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}/);
    await page.goto(`/sales/invoices/${inv}/edit`);
    await expect(page.getByRole("combobox", { name: "Customer" })).toBeDisabled();
    await label(page, "Line 1 quantity").fill("1"); // $125 < $200 paid
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /\$200\.00/)).toBeVisible();
    await expect(page).toHaveURL(/\/edit$/);
    await page.goto(`/sales/invoices/${inv}`);
    await expect(seen(page, "$50.00")).toBeVisible(); // unchanged balance
  });

  test("F04-N3 a void invoice: no Edit or Send, its edit URL says why, the customer link says nothing is owed", async ({ page, browser }) => {
    const email = freshEmail("void");
    const name = `Voided ${uniq()}`;
    await newCustomer(page, name, email);
    const id = await newInvoice(page, name);
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    const link = (await lastEmail(email)).links.find((l) => l.includes("/pay/"))!;
    await voidIt(page);
    await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
    await page.goto(`/sales/invoices/${id}/edit`);
    await expect(page.getByRole("heading", { name: "This invoice is void" })).toBeVisible();
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const cp = await anon.newPage();
    await cp.goto(link);
    await expect(cp.getByText("This invoice was cancelled")).toBeVisible();
    await expect(cp.getByText("$0.00").first()).toBeVisible();
    await anon.close();
  });

  test("F04-N4 another company can't open the invoice's PDF, edit page, receipt or deposit form data", async ({ page, browser }) => {
    const name = `Secret ${uniq()}`;
    await newCustomer(page, name);
    const inv = await newInvoice(page, name);
    const rec = await newReceipt(page, name);
    const other = await browser.newContext({ storageState: USERS.second.state });
    const p2 = await other.newPage();
    expect((await p2.request.get(`/sales/pdf/${inv}`)).status()).toBe(404);
    expect((await p2.request.get(`/sales/pdf/${rec}`)).status()).toBe(404);
    for (const url of [`/sales/invoices/${inv}/edit`, `/sales/receipts/${rec}`]) {
      await p2.goto(url);
      await expect(p2.getByRole("heading", { name: "This page could not be found" })).toBeVisible();
      await expect(p2.getByText(name)).toHaveCount(0);
    }
    await p2.goto("/sales/deposits/new");
    await expect(p2.getByText(name)).toHaveCount(0);
    await other.close();
  });

  test("F04-E18 a 300-char word with no spaces fits at 390px: invoice, customer page, customer view", async ({ page, browser }) => {
    const email = freshEmail("long");
    const name = `L${"o".repeat(50)}ng${uniq()}`.slice(0, 60);
    const cid = await newCustomer(page, name, email);
    const id = await newInvoice(page, name, "1", "x".repeat(300));
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await expect(seen(page, `Sent to ${email}`)).toBeVisible();
    const link = (await lastEmail(email)).links.find((l) => l.includes("/pay/"))!;
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [`/sales/invoices/${id}`, `/sales/customers/${cid}`, "/sales/customers", "/sales"]) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${url} scrolls sideways`).toBeLessThanOrEqual(1);
    }
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const cp = await anon.newPage();
    await cp.goto(link);
    const overflow = await cp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, "customer view scrolls sideways").toBeLessThanOrEqual(1);
    await anon.close();
  });

  test("F04-E17 session gone, then Send: lands on sign in, nothing sent", async ({ page, context }) => {
    const email = freshEmail("expired");
    const name = `Expired ${uniq()}`;
    await newCustomer(page, name, email);
    await newInvoice(page, name);
    await page.getByRole("button", { name: "Send" }).click();
    await context.clearCookies();
    await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
    await page.waitForURL(/\/sign-in/);
    expect(emailsTo(email)).toBe(0);
  });
});

test.describe("F06 deposits", () => {
  test("F06-E6 two tabs deposit the same receipt: the second is refused", async ({ page, context }) => {
    const name = `Race ${uniq()}`;
    await newCustomer(page, name);
    await newReceipt(page, name);
    const tab2 = await context.newPage();
    for (const p of [page, tab2]) {
      await p.goto("/sales/deposits/new");
      await p.getByRole("checkbox", { name: new RegExp(`from ${name}`) }).check();
    }
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/deposits\/[0-9a-f-]{36}\?saved=1/);
    await tab2.getByRole("button", { name: "Save" }).click();
    await expect(seen(tab2, "This deposit wasn't saved")).toBeVisible();
    await expect(tab2).toHaveURL(/deposits\/new/);
  });

  test("F06-E7 void a deposit: its receipt is waiting to be deposited again", async ({ page }) => {
    const name = `Undo dep ${uniq()}`;
    await newCustomer(page, name);
    const rec = await newReceipt(page, name);
    await page.goto("/sales/deposits/new");
    await page.getByRole("checkbox", { name: new RegExp(`from ${name}`) }).check();
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/deposits\/[0-9a-f-]{36}\?saved=1/);
    await voidIt(page);
    await page.goto(`/sales/receipts/${rec}`);
    await expect(seen(page, "Not deposited")).toBeVisible();
    await page.goto("/sales/deposits/new");
    await expect(page.getByRole("checkbox", { name: new RegExp(`from ${name}`) })).toBeVisible();
  });

  test("F06-N3 paying an invoice voided in another tab is refused or left as credit, never applied", async ({ page, context }) => {
    const name = `Void race ${uniq()}`;
    const cid = await newCustomer(page, name);
    const inv = await newInvoice(page, name);
    const tab2 = await context.newPage();
    await tab2.goto(`/sales/payments/new?customer=${cid}&invoice=${inv}`);
    await expect(label(tab2, "Amount received")).not.toHaveValue("");
    await page.goto(`/sales/invoices/${inv}`);
    await voidIt(page);
    await label(tab2, "Deposit to").selectOption({ label: "Checking" });
    await tab2.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(tab2, /wasn.t saved|void/i)).toBeVisible();
    await page.goto(`/sales/invoices/${inv}`);
    await expect(page.getByRole("link", { name: /^Payment/ })).toHaveCount(0);
  });

  test("F06-E8 back button after saving a deposit: nothing to deposit twice", async ({ page }) => {
    const name = `Back dep ${uniq()}`;
    await newCustomer(page, name);
    await newReceipt(page, name);
    await page.goto("/sales/deposits/new");
    await page.getByRole("checkbox", { name: new RegExp(`from ${name}`) }).check();
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/deposits\/[0-9a-f-]{36}\?saved=1/);
    await page.goBack();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: new RegExp(`from ${name}`) })).toHaveCount(0);
  });
});

test.describe("F18 credit memos", () => {
  test("F18-E1 credit bigger than what's owed stays on the customer; Apply credit uses it on the next invoice", async ({ page }) => {
    const name = `Big credit ${uniq()}`;
    const cid = await newCustomer(page, name);
    await newInvoice(page, name, "1"); // $125
    await page.goto(`/sales/credit-memos/new?customer=${cid}`);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 rate").fill("200");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/credit-memos\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "Credit available")).toBeVisible();
    await expect(seen(page, "$75.00")).toBeVisible();
    const inv2 = await newInvoice(page, name, "1");
    await page.goto(`/sales/customers/${cid}`);
    await page.getByRole("button", { name: "Apply credit" }).click();
    await expect(seen(page, "Credit applied to open invoices")).toBeVisible();
    await page.goto(`/sales/invoices/${inv2}`);
    await expect(seen(page, "$50.00")).toBeVisible();
  });

  test("F18-E2 void a credit memo: the invoice owes the full amount again", async ({ page }) => {
    const name = `Void credit ${uniq()}`;
    const cid = await newCustomer(page, name);
    const inv = await newInvoice(page, name, "2"); // $250
    await page.goto(`/sales/credit-memos/new?customer=${cid}`);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 rate").fill("100");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/credit-memos\/[0-9a-f-]{36}\?saved=1/);
    await voidIt(page);
    await page.goto(`/sales/invoices/${inv}`);
    await expect(page.getByRole("link", { name: /Credit memo/ })).toHaveCount(0);
    await expect(seen(page, "$250.00")).toBeVisible();
    await page.goto(`/sales/customers/${cid}`);
    await expect(page.getByText("$250.00").first()).toBeVisible();
  });

  test("F18-N1 a zero credit memo is refused", async ({ page }) => {
    const name = `Zero credit ${uniq()}`;
    const cid = await newCustomer(page, name);
    await page.goto(`/sales/credit-memos/new?customer=${cid}`);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 rate").fill("0");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/credit-memos\/new/);
    await expect(seen(page, /more than zero|at least|zero/i)).toBeVisible();
  });
});

test.describe("customers, receipts and filters", () => {
  test("M3-C5 an inactive customer isn't offered on a new invoice", async ({ page }) => {
    const name = `Gone ${uniq()}`;
    await newCustomer(page, name);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Make inactive" }).click();
    await expect(seen(page, "This customer is inactive")).toBeVisible();
    await page.goto("/sales/invoices/new");
    await page.getByRole("combobox", { name: "Customer" }).click();
    await page.keyboard.type(name);
    await expect(page.getByRole("option", { name: new RegExp(`^${name}`) })).toHaveCount(0);
  });

  test("M3-C6 double click Save on a new customer: one customer", async ({ page }) => {
    const name = `Once ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await page.getByRole("button", { name: "Save" }).dblclick();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.goto("/sales/customers");
    await expect(page.getByRole("link", { name, exact: true })).toHaveCount(1);
  });

  test("F25-E1 double click Save on a sales receipt: one receipt", async ({ page }) => {
    const name = `One receipt ${uniq()}`;
    await newCustomer(page, name);
    await page.goto("/sales/receipts/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await page.getByRole("button", { name: "Save", exact: true }).dblclick();
    await page.waitForURL(/\/sales\/receipts\/[0-9a-f-]{36}\?saved=1/);
    await page.goto(`/sales?type=sales_receipt&q=${encodeURIComponent(name)}`);
    await page.getByRole("table").or(seen(page, /Nothing matches/)).first().waitFor();
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(1);
  });

  test("S27-N1 junk filter values in the URL: the list still renders", async ({ page }) => {
    for (const qs of ["type=zzz", "status=<script>", "from=2026-02-30&to=abc", "customer=not-a-uuid", `q=${"%F0%9F%8C%AE".repeat(80)}`]) {
      await page.goto(`/sales?${qs}`);
      await expect(page.getByRole("heading", { name: "Sales", exact: true })).toBeVisible();
    }
  });
});
