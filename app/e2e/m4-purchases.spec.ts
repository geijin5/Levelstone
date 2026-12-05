import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asSecond, label, seen, fileInput } from "./fixtures";

// M4 purchases: vendors (S28 S29), bills (S30), pay bills (S31), expenses (S32), vendor credits
// (S33) and attachments (S52).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-5);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newVendor(page: Page, name: string, extra?: (p: Page) => Promise<void>) {
  await page.goto("/expenses/vendors/new");
  await label(page, /Display name/).fill(name);
  if (extra) await extra(page);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/vendors\/([0-9a-f-]{36})/)![1];
}

async function newBill(page: Page, vendorId: string, no: string, amount: string) {
  await page.goto(`/expenses/bills/new?vendor=${vendorId}`);
  await label(page, "Bill no.").fill(no);
  await pick(page, "Category line 1", "Office supplies");
  await label(page, "Category line 1 amount").fill(amount);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/bills\/([0-9a-f-]{36})/)![1];
}

test.describe("vendors", () => {
  test("M4-V1 the list sorts accented names in place, searches, and passes axe at both widths", async ({ page }) => {
    await page.goto("/expenses/vendors");
    await expect(page.getByRole("link", { name: "Maple Row Properties", exact: true })).toBeVisible();
    const names = await page.getByRole("table", { name: "Vendors" }).getByRole("link").filter({ hasNotText: /Enter bill|Pay/ }).allTextContents();
    const curic = names.findIndex((n) => n.startsWith("Ćurić"));
    const maple = names.findIndex((n) => n.startsWith("Maple Row"));
    expect(curic).toBeGreaterThanOrEqual(0);
    expect(curic).toBeLessThan(maple);
    await expectAccessible(page);
    await label(page, "Search vendors").fill("maple");
    await label(page, "Search vendors").press("Enter");
    await expect(page.getByRole("link", { name: "Maple Row Properties", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Ćurić/ })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/expenses/vendors");
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });

  test("M4-V2 a 1099 vendor's tax ID is only ever shown masked, and kept when left blank", async ({ page }) => {
    const name = `Contractor ${uniq()} with a deliberately long name for wrapping checks`.slice(0, 60);
    const id = await newVendor(page, name, async (p) => {
      await p.getByRole("checkbox", { name: /Track payments for a 1099/ }).check();
      await label(p, /Tax ID/).fill("98-7654321");
    });
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(seen(page, /•+4321/)).toBeVisible();
    await expect(page.getByText("98-7654321")).toHaveCount(0);
    await page.goto(`/expenses/vendors/${id}/edit`);
    await expect(page.locator("body")).not.toContainText("7654321");
    await label(page, "Phone").fill("555-0100");
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\?saved=1/);
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(seen(page, /•+4321/)).toBeVisible();
  });

  test("M4-V3 a vendor you still owe can't be made inactive", async ({ page }) => {
    const id = await newVendor(page, `Owed ${uniq()}`);
    await newBill(page, id, `B-${uniq()}`, "40.00");
    await page.goto(`/expenses/vendors/${id}`);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Make inactive" }).click();
    await expect(seen(page, /wasn.t changed/)).toBeVisible();
  });
});

test.describe("bills and paying them", () => {
  test("M4-B1 enter a bill, pay it from its page, and it reads paid", async ({ page }) => {
    const id = await newVendor(page, `Paper ${uniq()}`);
    const no = `B-${uniq()}`;
    const bill = await newBill(page, id, no, "125.50");
    await expect(page.getByRole("heading", { name: `Bill ${no}` })).toBeVisible();
    await expect(seen(page, "$125.50")).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "Pay this bill" }).click();
    await page.waitForURL(/pay-bills\?vendor=/);
    await expect(page.getByRole("checkbox", { name: new RegExp(`bill ${no}`) })).toBeChecked();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("link", { name: new RegExp(`Bill ${no}`) })).toBeVisible();
    await page.goto(`/expenses/bills/${bill}`);
    await expect(seen(page, "Paid")).toBeVisible();
  });

  test("M4-B2 a vendor credit comes off the bill when paying, and the payment is the difference", async ({ page }) => {
    const id = await newVendor(page, `Credit ${uniq()}`);
    const no = `B-${uniq()}`;
    await newBill(page, id, no, "100.00");
    await page.goto(`/expenses/vendor-credits/new?vendor=${id}`);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("30.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/vendor-credits\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "Credit available")).toBeVisible();
    await page.goto(`/expenses/pay-bills?vendor=${id}`);
    await expect(label(page, new RegExp(`Payment for .*bill ${no}`))).toHaveValue("70.00");
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "$70.00")).toBeVisible();
  });

  test("M4-B3 paying more than is owed is refused before anything is saved", async ({ page }) => {
    const id = await newVendor(page, `Over ${uniq()}`);
    const no = `B-${uniq()}`;
    await newBill(page, id, no, "20.00");
    await page.goto(`/expenses/pay-bills?vendor=${id}`);
    await label(page, new RegExp(`Payment for .*bill ${no}`)).fill("25.00");
    await page.getByRole("button", { name: "Save payments" }).click();
    await expect(seen(page, /more than the \$20\.00 left/)).toBeVisible();
    await expect(page).toHaveURL(/pay-bills/);
  });

  test("M4-B4 a bill with no lines or a duplicate number is refused", async ({ page }) => {
    const id = await newVendor(page, `Dup ${uniq()}`);
    const no = `B-${uniq()}`;
    await newBill(page, id, no, "10.00");
    await page.goto(`/expenses/bills/new?vendor=${id}`);
    await label(page, "Bill no.").fill(no);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /line/i)).toBeVisible();
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("10.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /already/i)).toBeVisible();
    await expect(page).toHaveURL(/bills\/new/);
  });
});

test.describe("expenses", () => {
  test("M4-E1 record a card expense with no payee; it's on the Expenses list", async ({ page }) => {
    const ref = `R${uniq()}`;
    await page.goto("/expenses/expenses/new");
    await label(page, "Paid from").selectOption({ label: "Business credit card (card)" });
    await label(page, "Ref no.").fill(ref);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("18.25");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "No payee")).toBeVisible();
    await page.goto(`/expenses?q=${ref}`);
    await expect(page.getByRole("cell", { name: ref, exact: true })).toBeVisible();
    await expectAccessible(page);
  });

  test("M4-E2 the Expenses list filters by type and passes axe at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/expenses?type=bill");
    await expectNoSideScroll(page);
    await expectAccessible(page);
    const types = await page.getByRole("table").getByRole("link").allTextContents();
    expect(types.length).toBeGreaterThan(0);
    for (const t of types) expect(t).toMatch(/^Bill/);
  });
});

test.describe("attachments", () => {
  test("M4-A1 attach a receipt, download it, refuse a non-receipt, remove it", async ({ page }) => {
    await page.goto("/expenses/expenses/new");
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("9.99");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0); // the form has gone, not just the URL
    await page.waitForLoadState("networkidle"); // and the new page is wired up
    const file = fileInput(page);
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await file.setInputFiles({ name: "receipt café.pdf", mimeType: "application/pdf", buffer: pdf });
    const link = page.getByRole("link", { name: "receipt café.pdf" });
    await expect(link).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    expect(download.suggestedFilename()).toBe("receipt café.pdf");
    // an HTML page renamed to .pdf is caught by its bytes
    await file.setInputFiles({ name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") });
    await expect(seen(page, /isn.t supported/)).toBeVisible();
    await expect(page.getByRole("link", { name: "fake.pdf" })).toHaveCount(0);
    await page.getByRole("button", { name: "Remove receipt café.pdf" }).click();
    await expect(page.getByRole("link", { name: "receipt café.pdf" })).toHaveCount(0);
    await page.goto("/settings/lists/attachments?show=unlinked");
    await expect(page.getByRole("link", { name: "receipt café.pdf" }).first()).toBeVisible();
    // the Added date reads like every other date in the app
    await expect(page.getByRole("row", { name: /receipt café\.pdf/ }).first()).toContainText(/\d{2}\/\d{2}\/\d{4}/);
    await expect(page.locator("main")).not.toContainText("undefined");
    await expectAccessible(page);
  });

  test("M4-A2 another company can't download your file, and a cross-site upload is refused", async ({ page, browser, request }) => {
    await page.goto("/settings/lists/attachments", { waitUntil: "networkidle" });
    await fileInput(page).setInputFiles({ name: `private-${uniq()}.png`, mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") });
    const href = await page.getByRole("link", { name: /^private-/ }).first().getAttribute("href");
    expect(href).toMatch(/^\/api\/attachments\/[0-9a-f-]{36}$/);
    const other = await browser.newContext(asSecond);
    const r = await other.request.get(href!);
    expect(r.status()).toBe(404);
    await other.close();
    const cross = await request.post("/api/attachments/start", { headers: { Origin: "https://evil.example" }, data: { name: "x.png", size: 8 } });
    expect(cross.status()).toBe(403);
  });
});
