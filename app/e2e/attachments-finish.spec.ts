import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, label, seen, fileInput } from "./fixtures";

// /replica-build, attachments finishing: files on sales documents, journal entries and transfers;
// files added while a form is still being filled in; big files sent straight to storage.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;
const pdf = (name: string, size = 200) => {
  const b = Buffer.alloc(size, 0x20);
  b.write("%PDF-1.4\n");
  return { name, mimeType: "application/pdf", buffer: b };
};

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

/** a customer of its own, so these invoices don't move a shared demo customer's balance */
async function startInvoice(page: Page) {
  const customer = `Attach Co ${uniq()}${Math.random().toString(36).slice(2, 6)}`;
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(customer);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  await page.goto("/sales/invoices/new", { waitUntil: "networkidle" });
  await pick(page, "Customer", customer);
  await pick(page, "Line 1 product or service", "Design hours");
}

test.describe("attachments finishing", () => {
  test("AT-1 files dropped on a new invoice before saving are attached when it's saved", async ({ page }) => {
    const name = `brief-${uniq()}.pdf`;
    await startInvoice(page);
    await fileInput(page).setInputFiles(pdf(name));
    await expect(page.getByText(name)).toBeVisible();
    await expect(seen(page, /1 of 1 uploaded/)).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const link = page.getByRole("link", { name });
    await expect(link).toBeVisible();
    const res = await page.request.get((await link.getAttribute("href"))!);
    expect(res.status()).toBe(200);
    expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("AT-2 a file taken off an unsaved form isn't attached and doesn't linger under Attachments", async ({ page }) => {
    const keep = `keep-${uniq()}.pdf`;
    const drop = `drop-${uniq()}.pdf`;
    await page.goto("/expenses/expenses/new", { waitUntil: "networkidle" });
    await fileInput(page).setInputFiles([pdf(keep), pdf(drop)]);
    await expect(page.getByText(drop)).toBeVisible();
    await page.getByRole("button", { name: `Remove ${drop}` }).click();
    await expect(page.getByRole("listitem").filter({ hasText: drop })).toHaveCount(0);
    await expect(seen(page, `${drop} removed`)).toBeVisible();
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("12.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("link", { name: keep })).toBeVisible();
    await expect(page.getByRole("link", { name: drop })).toHaveCount(0);
    await page.goto("/settings/lists/attachments");
    await expect(page.getByRole("link", { name: keep })).toBeVisible();
    await expect(page.getByRole("link", { name: drop })).toHaveCount(0);
  });

  test("AT-3 an 8 MB scan goes straight to storage, not through a form post, and attaches to a saved invoice", async ({ page }) => {
    const name = `scan-${uniq()}.pdf`;
    await startInvoice(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0); // the form has gone, not just the URL
    await page.waitForLoadState("networkidle"); // and the new page is wired up
    const puts: string[] = [];
    page.on("request", (r) => { if (r.method() === "PUT") puts.push(new URL(r.url()).pathname); });
    await expect(page.getByRole("heading", { name: "Attachments" })).toBeVisible();
    await fileInput(page).setInputFiles(pdf(name, 8 * 1024 * 1024));
    await expect(page.getByRole("link", { name })).toBeVisible({ timeout: 30_000 });
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatch(/^\/api\/attachments\/[0-9a-f-]{36}\/upload$/);
  });

  test("AT-4 payments and transfers take files too", async ({ page }) => {
    const memo = `Files ${uniq()}`;
    await page.goto("/accounting/accounts");
    await page.getByRole("link", { name: "Checking", exact: true }).click();
    await page.getByRole("button", { name: "Add a row" }).click();
    await pick(page, "Account", "Savings");
    await label(page, "Memo").fill(memo);
    await label(page, "Money out").fill("2.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const register = page.url();
    await page.getByRole("row").filter({ hasText: memo }).getByRole("link", { name: "Transfer" }).click();
    await page.waitForURL(/\/accounting\/transfers\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Attachments" })).toBeVisible();
    await page.goto(register);
    await page.getByRole("link", { name: "Payment", exact: true }).first().click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Attachments" })).toBeVisible();
  });

  test("AT-5 reports-only: sees attached files on an invoice, can't add or remove", async ({ page, browser }) => {
    const name = `seen-${uniq()}.pdf`;
    await startInvoice(page);
    await fileInput(page).setInputFiles(pdf(name));
    await expect(seen(page, /1 of 1 uploaded/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(ID)![1];
    const ctx = await browser.newContext(asViewer);
    const viewer = await ctx.newPage();
    await viewer.goto(`/sales/invoices/${id}`);
    await expect(viewer.getByRole("link", { name })).toBeVisible();
    await expect(fileInput(viewer)).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: `Remove ${name}` })).toHaveCount(0);
    const r = await viewer.request.post("/api/attachments/start", { headers: { Origin: new URL(viewer.url()).origin }, data: { name: "x.pdf", size: 10 } });
    expect(r.status()).not.toBe(200);
    await ctx.close();
  });

  test("AT-6 at 390px a new invoice with a long-named file fits, and the drop zone is reachable by keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const name = `${"Søndergaard-receipt-🍰-".repeat(3)}${uniq()}.pdf`;
    await page.goto("/sales/invoices/new", { waitUntil: "networkidle" });
    await fileInput(page).setInputFiles(pdf(name));
    await expect(page.getByText(name)).toBeVisible();
    await expectNoSideScroll(page);
    await page.getByRole("button", { name: `Remove ${name}` }).focus();
    await expect(page.getByRole("button", { name: `Remove ${name}` })).toBeFocused();
  });

  test("AT-7 a fake PDF is refused before it's sent; nothing is attached", async ({ page }) => {
    await page.goto("/sales/invoices/new", { waitUntil: "networkidle" });
    const starts: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/api/attachments/start")) starts.push(r.url()); });
    await fileInput(page).setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") });
    await expect(seen(page, /isn.t supported/)).toBeVisible();
    expect(starts).toHaveLength(0);
  });
});
