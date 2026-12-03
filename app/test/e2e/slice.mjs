// End-to-end check of the vertical slice against a running server (fresh database):
// setup → invoice (new customer added inline) → receive payment → reports.
// Mostly keyboard-driven. Fails on any console error or page error.
//
//   node test/e2e/slice.mjs http://localhost:3100 [msedge|chrome]
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "http://localhost:3100";
const channel = process.argv[3] ?? "msedge";
const problems = [];
const step = (s) => console.log("·", s);
const assert = (cond, msg) => { if (!cond) throw new Error("ASSERT: " + msg); };

const browser = await chromium.launch({ channel, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

try {
  step("home redirects to setup on an empty database");
  await page.goto(base + "/");
  await page.waitForURL("**/setup");

  step("S01 setup: submit empty shows an error, then create the company");
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.getByText("Enter your business name").waitFor();
  await page.getByLabel("Business name").fill("Test Workshop");
  await page.getByLabel("Time zone").selectOption("America/Chicago");
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.waitForURL(base + "/");
  await page.getByText("Test Workshop").first().waitFor();

  step("S21 invoice: keyboard only, add a customer inline");
  await page.goto(base + "/sales/invoices/new");
  const customer = page.getByRole("combobox", { name: "Customer" });
  await customer.focus();
  await page.keyboard.press("Enter"); // open
  await page.keyboard.type("Maple Clinic");
  // "Add customer" row is the first option; Enter picks the highlighted row
  await page.getByRole("option", { name: /Add customer/ }).waitFor();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add a customer" });
  await dialog.waitFor();
  assert((await dialog.getByLabel("Display name").inputValue()) === "Maple Clinic", "typed name carried into the dialog");
  await dialog.getByLabel("Display name").press("Enter"); // focus starts in the name field; Enter submits
  await dialog.waitFor({ state: "hidden" });
  assert((await customer.textContent())?.includes("Maple Clinic"), "new customer is selected");

  step("S21: add a product inline from the line picker, by keyboard");
  const lineCombo = page.getByRole("combobox", { name: "Line 1 product or service" });
  await lineCombo.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Logo design");
  await page.getByRole("option", { name: /Add product or service/ }).waitFor();
  await page.keyboard.press("Enter");
  const itemDialog = page.getByRole("dialog", { name: "Add a product or service" });
  await itemDialog.waitFor();
  assert(await itemDialog.getByLabel("Name").evaluate((el) => el === document.activeElement), "focus starts in the Name field");
  await itemDialog.getByLabel("Price").fill("400");
  await itemDialog.getByLabel("Price").press("Enter");
  await itemDialog.waitFor({ state: "hidden" });
  assert((await page.getByLabel("Line 1 rate").inputValue()) === "400.00", "rate filled from the new product");
  await page.getByLabel("Line 1 quantity").fill("2.5");
  await page.getByText("$1,000.00").first().waitFor();

  step("S21: save with the keyboard");
  await page.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  await page.getByRole("heading", { name: "Invoice 1001" }).waitFor();
  await page.getByText("Invoice 1001 saved").waitFor();
  const invoiceUrl = page.url().split("?")[0];

  step("S24: receive payment from the invoice, deposit straight to Checking");
  await page.getByRole("link", { name: "Receive payment" }).click();
  await page.waitForURL(/\/sales\/payments\/new\?customer=/);
  assert((await page.getByLabel("Amount received").inputValue()) === "1,000.00", "amount defaults to the invoice balance");
  await page.getByLabel("Deposit to").selectOption({ label: "Checking" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1/);
  await page.getByRole("link", { name: /Invoice 1001/ }).waitFor();

  step("invoice is paid, the sales list shows both");
  await page.goto(invoiceUrl);
  await page.getByText("Paid", { exact: true }).waitFor();
  await page.goto(base + "/sales");
  await page.getByRole("link", { name: /1001/ }).waitFor();
  assert((await page.locator("tbody tr").count()) === 2, "invoice + payment listed");

  step("S40: profit and loss shows the income; the balance sheet balances");
  await page.goto(base + "/reports/profit-and-loss");
  await page.getByRole("cell", { name: /Service income/ }).waitFor();
  assert(await page.getByRole("row", { name: /Net income.*1,000\.00/ }).count() > 0, "net income 1,000");
  await page.goto(base + "/reports/balance-sheet");
  await page.getByRole("row", { name: /Total assets.*1,000\.00/ }).waitFor();
  assert((await page.getByText("These books don't balance").count()) === 0, "balance sheet balances");

  step("S02 home reflects it");
  await page.goto(base + "/");
  await page.getByText("Checking").first().waitFor();

  step("unknown invoice id shows the not-found page, not a crash");
  // with streaming (Partial Prerender) the shell is already sent with 200; notFound() then renders the 404 UI
  await page.goto(base + "/sales/invoices/00000000-0000-4000-8000-0000000000ff");
  await page.getByText(/could not be found/i).waitFor();
  await page.goto(base + "/sales/invoices/not-a-real-id");
  await page.getByText(/could not be found/i).waitFor();
  problems.splice(0, problems.length, ...problems.filter((p) => !p.includes("404")));

  await browser.close();
} catch (e) {
  await page.screenshot({ path: "test/e2e/failure.png", fullPage: true }).catch(() => {});
  await browser.close();
  console.error(e);
  process.exit(1);
}

if (problems.length) {
  console.error("Problems:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("slice ok");
