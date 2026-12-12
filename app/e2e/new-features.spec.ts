import type { Page } from "@playwright/test";
import { test, expect, asDemo, asViewer, label, seen, freshEmail, lastEmail, expectAccessible } from "./fixtures";

// Statements, Snap a receipt, recurring transactions, automatic emails and inventory.
// The services behind them: test/statements, recurring, reminders and inventory .test.ts.

const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}(\\s|$)`) }).first().click();
}

async function customerWithInvoice(page: Page, name: string, email?: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  if (email) await label(page, /^Email/).fill(email);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  const customerUrl = page.url().split("?")[0];
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", name);
  await pick(page, "Line 1 product or service", "Design hours");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  return customerUrl;
}

test.describe("as an admin", () => {
  test.use(asDemo);

  test("STMT-1 a customer's statement: on screen, as a PDF, and emailed", async ({ page }) => {
    const email = freshEmail("statement");
    const name = `Statement customer ${uniq()}`;
    const url = await customerWithInvoice(page, name, email);
    await page.goto(url);
    await page.getByRole("link", { name: "Statement", exact: true }).click();
    await page.waitForURL(/\/sales\/statements\/new\?customer=/);
    await expect(page.getByRole("heading", { name: "Statement", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Invoice \d+, / })).toBeVisible();
    await expectAccessible(page);
    const pdf = await page.request.get(`/sales/statements/pdf?customer=${url.split("/").pop()}`);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

    const form = page.getByRole("form", { name: "Email the statement" });
    await expect(form.getByRole("textbox", { name: "To", exact: true })).toHaveValue(email);
    await form.getByRole("button", { name: "Email statement" }).click();
    await expect(seen(page, `Statement sent to ${email}`)).toBeVisible();
    const m = await lastEmail(email);
    expect(m.subject).toMatch(/^Statement from /);
    expect(m.text).toMatch(/is due\./);
  });

  test("SNAP-1 snap a receipt: the photo is attached to a new expense", async ({ page }) => {
    await page.route("**/api/receipts/read", (r) => r.fulfill({ json: { merchant: null, totalCents: null, date: null, vendor: null, categoryId: null, note: null } }));
    await page.goto("/expenses");
    await page.getByRole("main").getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: "Snap a receipt" }).click();
    await page.waitForURL("/expenses/receipt");
    await expect(page.getByRole("heading", { name: "Snap a receipt", level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(/Snap a receipt/);
    await expectAccessible(page);
    const name = `receipt-${uniq()}.pdf`;
    const b = Buffer.alloc(300, 0x20);
    b.write("%PDF-1.4\n");
    await page.getByLabel("Receipt photo").setInputFiles({ name, mimeType: "application/pdf", buffer: b });
    await expect(seen(page, name)).toBeVisible();
    // nothing typed: says what's missing
    await page.getByRole("button", { name: "Save and view" }).click();
    await expect(seen(page, "Enter the total from the receipt")).toBeVisible();
    await page.getByLabel("Total").fill("48.20");
    await pick(page, "What was it for?", "Meals");
    await page.getByRole("button", { name: "Save and view" }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, name)).toBeVisible();
    await expect(seen(page, "$48.20")).toBeVisible();
  });

  test("RECUR-1 make an invoice recurring; pause, resume and delete it", async ({ page }) => {
    const name = `Recurring customer ${uniq()}`;
    await customerWithInvoice(page, name);
    await page.getByRole("link", { name: "Make recurring" }).click();
    await page.waitForURL(/\/settings\/recurring\/new\?from=/);
    await expectAccessible(page);
    const title = `${name} retainer`;
    await page.getByLabel("Name").fill(title);
    await page.getByLabel("Ends").selectOption("count");
    await page.getByLabel("Number of times").fill("6");
    await page.getByRole("button", { name: "Make recurring" }).click();
    await page.waitForURL("/settings/recurring?saved=1");
    await expect(seen(page, "Recurring transaction saved")).toBeVisible();
    const row = page.getByRole("row").filter({ hasText: title });
    await expect(row).toContainText("Every month");
    await expect(row).toContainText("0 of 6 made");
    await expectAccessible(page);
    await row.getByRole("button", { name: `Pause ${title}` }).click();
    await expect(row).toContainText("Paused");
    await row.getByRole("button", { name: `Resume ${title}` }).click();
    await expect(row).not.toContainText("Paused");
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: `Delete ${title}` }).click();
    await expect(page.getByRole("row").filter({ hasText: title })).toHaveCount(0);
  });

  test("AUTO-1 automatic emails: overdue reminders and estimated tax settings", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("link", { name: "Automatic emails" }).click();
    await page.waitForURL("/settings/automation");
    await expectAccessible(page);
    await page.getByRole("checkbox", { name: "Send overdue reminders automatically" }).click();
    await page.getByRole("textbox", { name: "Days after the due date" }).fill("5, 20");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(seen(page, "Overdue reminders saved")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Days after the due date" })).toHaveValue("5, 20");
    // put it back
    await page.getByRole("checkbox", { name: "Send overdue reminders automatically" }).click();
    await page.getByRole("textbox", { name: "Days after the due date" }).fill("3, 14, 30");
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(seen(page, "Overdue reminders saved")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Email me before each estimated tax payment" })).toBeVisible();
  });

  test("INV-1 an inventory product: starting stock, a sale takes it out, a count corrects it", async ({ page }) => {
    const name = `Tank ${uniq()}`;
    await page.goto("/sales/products/new");
    await page.getByRole("radio", { name: /Inventory/ }).check();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await page.getByRole("textbox", { name: "Price", exact: true }).fill("40");
    await page.getByRole("textbox", { name: "Cost", exact: true }).fill("25");
    await label(page, "Quantity on hand").fill("5");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/products\?saved=/);
    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toContainText("Inventory");
    await expect(row.getByRole("cell").nth(5)).toHaveText("5");

    // sell two
    const buyer = `Tank buyer ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(buyer);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", buyer);
    await pick(page, "Line 1 product or service", name);
    await label(page, "Line 1 quantity").fill("2");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);

    await page.goto("/sales/products");
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { name: "Stock" })).toBeVisible();
    await expect(page.getByRole("table", { name: /Stock movements/ })).toContainText("-2");
    await expectAccessible(page);
    const form = page.getByRole("form", { name: "Adjust quantity" });
    await expect(form).toContainText("Now 3");
    await form.getByLabel("Counted quantity").fill("1");
    await form.getByRole("button", { name: "Adjust quantity" }).click();
    await expect(seen(page, "Quantity on hand set to 1")).toBeVisible();
    await expect(form).toContainText("Now 1");
    await expect(seen(page, "$25.00")).toBeVisible(); // average cost
  });
});

test.describe("as a viewer", () => {
  test.use(asViewer);

  test("VIEW-1 a viewer sees statements and recurring, but can't change them", async ({ page }) => {
    await page.goto("/sales/statements/new");
    await expect(page.getByRole("heading", { name: "Statement", level: 1 })).toBeVisible();
    await expect(page.getByRole("form", { name: "Email the statement" })).toHaveCount(0);
    await page.goto("/settings/recurring");
    await expect(page.getByRole("heading", { name: "Recurring transactions", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Pause / })).toHaveCount(0);
    await page.goto("/expenses/receipt");
    await expect(seen(page, /permission|can’t|can't/i)).toBeVisible();
  });
});

test.describe("import and mileage", () => {
  test.use(asDemo);

  test("IMP-1 import customers from a CSV: preview, import, skip what's already there", async ({ page }) => {
    const a = `Imported ${uniq()}`, b = `Imported ${uniq()}`;
    const file = { name: "customers.csv", mimeType: "text/csv", buffer: Buffer.from(`Customer,E-mail,City\n${a},a@example.test,Springfield\n${b},,Peoria\n,nobody@example.test,\n`) };
    await page.goto("/sales/customers");
    await page.getByRole("link", { name: "Import" }).click();
    await page.waitForURL("/settings/import?kind=customers");
    await expect(page.getByRole("heading", { name: "Import from a spreadsheet", level: 1 })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("main").locator("input[type=file]").setInputFiles(file);
    await expect(page.getByRole("combobox", { name: "Email" })).toHaveValue("1");
    const preview = page.getByRole("table", { name: "Import preview" });
    await expect(preview.getByRole("row").filter({ hasText: a })).toContainText("Ready");
    await expect(preview.getByRole("row").filter({ hasText: "(blank)" })).toContainText("No name");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Import 2 customers" }).click();
    await expect(seen(page, "Imported 2 customers")).toBeVisible();
    await page.getByRole("link", { name: "See your customers" }).click();
    await page.waitForURL("/sales/customers");
    await expect(page.getByRole("link", { name: a }).first()).toBeVisible();

    // the same file again: both already there
    await page.goto("/settings/import?kind=customers");
    await page.getByRole("main").locator("input[type=file]").setInputFiles(file);
    await expect(page.getByRole("table", { name: "Import preview" }).getByRole("row").filter({ hasText: a })).toContainText("Already in your list");
    await expect(page.getByRole("button", { name: /^Import 0 / })).toBeDisabled();
  });

  test("MILE-2 a rate from January 1 and another from July 1; each trip at the rate on its date", async ({ page }) => {
    await page.goto("/expenses/mileage");
    const card = page.getByRole("main");
    const rates = card.getByRole("list", { name: "Mileage rates" });
    const picks = card.getByRole("group", { name: "Start the rate on" }).getByRole("button");
    await card.getByRole("spinbutton", { name: "Cents a mile" }).fill("70");
    await picks.first().click();
    await expect(picks.first()).toHaveAttribute("aria-pressed", "true");
    await card.getByRole("button", { name: "Add rate" }).click();
    await expect(seen(page, /^70¢ a mile from Jan/)).toBeVisible();
    await card.getByRole("spinbutton", { name: "Cents a mile" }).fill("72.5");
    await picks.nth(1).click();
    await card.getByRole("button", { name: "Add rate" }).click();
    await expect(seen(page, /^72\.5¢ a mile from Jul/)).toBeVisible();
    await expect(rates.getByRole("listitem").filter({ hasText: /From Jan.*70¢ a mile/ })).toBeVisible();
    await expect(rates.getByRole("listitem").filter({ hasText: /From Jul.*72\.5¢ a mile/ })).toBeVisible();
    await expectAccessible(page);

    // put the demo back: take both dated rates away again
    for (const name of [/^Remove 72\.5¢ a mile from Jul/, /^Remove 70¢ a mile from Jan/]) {
      await rates.getByRole("button", { name }).click();
      await expect(rates.getByRole("button", { name })).toHaveCount(0);
    }
  });

  test("MILE-1 faster mileage: a usual trip, round trip, log again today, monthly report", async ({ page }) => {
    const place = `Job ${uniq()}`;
    await page.goto("/expenses/mileage");
    const form = page.getByRole("form", { name: "Add a trip" });
    await form.getByRole("spinbutton", { name: "Miles", exact: true }).fill("10");
    await form.getByRole("textbox", { name: "From", exact: true }).fill("Shop");
    await form.getByRole("textbox", { name: "To", exact: true }).fill(place);
    await form.getByRole("checkbox", { name: /Round trip: there and back \(20 miles\)/ }).click();
    await form.getByRole("button", { name: "Add trip" }).click();
    await expect(seen(page, "Trip added: 20 miles")).toBeVisible();

    // now it's a usual trip: one tap fills the form
    await form.getByRole("button", { name: `Use Shop to ${place}, 20 miles` }).click();
    await expect(form.getByRole("spinbutton", { name: "Miles", exact: true })).toHaveValue("20");
    await expect(form.getByRole("textbox", { name: "To", exact: true })).toHaveValue(place);

    // log the logged trip again today
    const row = page.getByRole("row").filter({ hasText: `Shop to ${place}` });
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: /again today$/ }).click();
    await expect(seen(page, "Logged again today: 20 miles")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: `Shop to ${place}` })).toHaveCount(2);

    await expect(page.getByRole("table", { name: "Miles by month" })).toBeVisible();
    await expectAccessible(page);
    const href = await page.getByRole("link", { name: "Download the log (CSV)" }).getAttribute("href");
    const csv = await (await page.request.get(href!)).text();
    expect(csv).toContain(`Shop,${place},Business,,20,Round trip`);
  });
});
