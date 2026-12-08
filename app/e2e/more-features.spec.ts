import type { Page } from "@playwright/test";
import { test, expect, asDemo, asViewer, label, seen, expectAccessible } from "./fixtures";

// The 1099 summary, invoice style, low stock and purchase orders, and jobs.
// The services behind them: test/form-1099, doc-style, purchase-orders and jobs .test.ts.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}(\\s|$)`) }).first().click();
}
const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);

test.describe("as an admin", () => {
  test.use(asDemo);

  test("TEN99-1 a 1099 vendor shows on the summary and in the CSV", async ({ page }) => {
    const name = `Contractor ${uniq()}`;
    await page.goto("/expenses/vendors/new");
    await label(page, /Display name/).fill(name);
    await page.getByRole("checkbox", { name: /Track payments for a 1099/ }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);
    await page.goto("/expenses/vendors");
    await page.getByRole("link", { name: "1099 summary" }).click();
    await expect(page.getByRole("heading", { name: "1099 summary", level: 1 })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: name })).toContainText("Not needed");
    await expectAccessible(page);
    const year = await page.locator("nav[aria-label=Year] [aria-current=page]").innerText();
    const csv = await page.request.get(`/expenses/vendors/1099/export?year=${year}`);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toContain(`${name},`);
  });

  test("STYLE-1 a brand colour: too light is refused, a dark one saves, and the sample PDF draws", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("link", { name: "Invoice style" }).click();
    await expect(page.getByRole("heading", { name: "Invoice style", level: 1 })).toBeVisible();
    await expectAccessible(page);
    const own = page.getByRole("textbox", { name: "Or your own colour" });
    await own.fill("#ffee88");
    await page.getByRole("button", { name: "Save style" }).click();
    await expect(seen(page, /too light to read/)).toBeVisible();
    await page.getByRole("radio", { name: "Navy" }).check();
    await page.getByRole("button", { name: "Save style" }).click();
    await expect(seen(page, "Invoice style saved")).toBeVisible();
    const pdf = await page.request.get("/settings/invoice-style/sample");
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    await page.reload();
    await expect(page.getByRole("radio", { name: "Navy" })).toBeChecked();
    // back to plain, for the other tests' PDFs
    await page.getByRole("radio", { name: "None (greys)" }).check();
    await page.getByRole("button", { name: "Save style" }).click();
    await expect(seen(page, "Invoice style saved")).toBeVisible();
  });

  test("PO-1 a product runs low, is ordered on a purchase order, and received into a bill", async ({ page }) => {
    const vendor = `Supplier ${uniq()}`;
    await page.goto("/expenses/vendors/new");
    await label(page, /Display name/).fill(vendor);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);

    const name = `Cylinder ${uniq()}`;
    await page.goto("/sales/products/new");
    await page.getByRole("radio", { name: /Inventory/ }).check();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await page.getByRole("textbox", { name: "Price", exact: true }).fill("40");
    await page.getByRole("textbox", { name: "Cost", exact: true }).fill("25");
    await label(page, "Reorder when down to").fill("5");
    await label(page, "Usual order quantity").fill("10");
    await label(page, "Quantity on hand").fill("2");
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/products\?saved=/);
    await expect(page.getByRole("row").filter({ hasText: name })).toContainText("Low");

    await page.goto("/expenses/purchase-orders");
    await expect(seen(page, new RegExp(`${name} \\(2 on hand\\)`))).toBeVisible();
    await page.getByRole("link", { name: "Order them" }).click();
    await page.waitForURL(/\/expenses\/purchase-orders\/new\?low=1/);
    await expectAccessible(page);
    await page.getByRole("combobox", { name: "Vendor" }).selectOption({ label: vendor });
    const form = page.getByRole("form", { name: "Purchase order" });
    // the low products are filled in at their usual quantity; keep only ours
    await expect(form.getByRole("combobox", { name: /^Product \d+$/ }).first()).toBeVisible();
    for (let n = await form.getByRole("button", { name: /^Remove product/ }).count(); n > 1; n--) {
      const rows = form.getByRole("combobox", { name: /^Product \d+$/ });
      for (let i = 0; i < (await rows.count()); i++) {
        if ((await rows.nth(i).locator("option:checked").innerText()) !== name) { await form.getByRole("button", { name: `Remove product ${i + 1}` }).click(); break; }
      }
    }
    await expect(form.getByRole("textbox", { name: "Quantity 1" })).toHaveValue("10");
    await page.getByRole("button", { name: "Save purchase order" }).click();
    await page.waitForURL(/\/expenses\/purchase-orders\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("heading", { name: /^Purchase order \d+$/ })).toBeVisible();
    await expect(page.getByRole("table", { name: "Products ordered" })).toContainText("$250.00");
    await expectAccessible(page);
    const pdf = await page.request.get(`${page.url().split("?")[0]}/pdf`);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");

    await page.getByRole("button", { name: "Received: make the bill" }).click();
    await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "$250.00").first()).toBeVisible();
    await page.goto("/sales/products");
    await expect(page.getByRole("row").filter({ hasText: name }).getByRole("cell").nth(5)).toHaveText("12");
  });

  test("JOB-1 a job: tag an invoice and see what it made", async ({ page }) => {
    const job = `Remodel ${uniq()}`;
    await page.goto("/expenses/jobs");
    await expectAccessible(page);
    await page.getByRole("textbox", { name: "Job name" }).fill(job);
    await page.getByRole("button", { name: "Add job" }).click();
    await page.waitForURL(/\/expenses\/jobs\/[0-9a-f-]{36}$/);
    const jobUrl = page.url();
    await expect(page.getByRole("heading", { name: job, level: 1 })).toBeVisible();

    const customer = `Job customer ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(customer);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", customer);
    await pick(page, "Line 1 product or service", "Design hours");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    await page.getByRole("combobox", { name: "Job" }).selectOption({ label: job });
    await expect(seen(page, `Added to ${job}`)).toBeVisible();

    await page.goto(jobUrl);
    await expect(page.getByRole("table", { name: `Transactions on ${job}` })).toContainText("Invoice");
    await expectAccessible(page);
    await page.goto("/expenses/jobs");
    await expect(page.getByRole("row").filter({ hasText: job })).toContainText("1 transaction");
  });
});

test.describe("as a view-only member", () => {
  test.use(asViewer);

  test("VIEW-2 sees jobs, orders and the 1099 summary but can't change them", async ({ page }) => {
    await page.goto("/expenses/jobs");
    await expect(page.getByRole("heading", { name: "Jobs", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add job" })).toHaveCount(0);
    await page.goto("/expenses/vendors/1099");
    await expect(page.getByRole("heading", { name: "1099 summary", level: 1 })).toBeVisible();
    await page.goto("/settings/invoice-style");
    await expect(page.getByRole("button", { name: "Save style" })).toHaveCount(0);
    await page.goto("/expenses/purchase-orders/new");
    await expect(seen(page, /role can.t do this/i).first()).toBeVisible();
  });
});
