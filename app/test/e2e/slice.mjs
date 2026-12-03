// End-to-end check against a running server on a fresh database, emails going to OUTBOX_DIR:
// sign up → confirm by email → setup → invoice (customer and product added inline) → receive
// payment → reports → sign out/in → a second user sees none of it → reset password → delete account.
// Mostly keyboard-driven. Fails on any console error or page error.
//
//   npm run e2e    (starts the server for you; see scripts/e2e.mjs)
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const outbox = process.env.OUTBOX_DIR;
if (!outbox) throw new Error("OUTBOX_DIR is not set; run through `npm run e2e`");
/** newest email to this address, waiting briefly for it */
async function lastEmail(to) {
  for (let i = 0; i < 40; i++) {
    const files = fs.existsSync(outbox) ? fs.readdirSync(outbox).filter((f) => f.endsWith(".json")).sort().reverse() : [];
    for (const f of files) {
      const m = JSON.parse(fs.readFileSync(path.join(outbox, f), "utf8"));
      if (m.to === to) return m;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("no email to " + to);
}
const PW = "a long test password";
// Note: Next 16 keeps visited pages mounted but hidden, so every getByLabel below is narrowed to visible fields.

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
  step("signed out: the books redirect to sign-in");
  await page.goto(base + "/sales");
  await page.waitForURL(/\/sign-in\?next=%2Fsales/);

  step("sign up: weak password refused, then a confirmation email");
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.waitForURL("**/sign-up");
  await page.getByRole("heading", { name: "Create your account" }).waitFor();
  await page.getByLabel("Email").locator("visible=true").fill("owner@example.test");
  await page.getByLabel("Password").locator("visible=true").fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Use at least 10 characters").locator("visible=true").first().waitFor();
  await page.getByLabel("Password").locator("visible=true").fill(PW);
  await page.getByLabel("Password").locator("visible=true").press("Enter");
  await page.waitForURL("**/check-email?for=sign-up");

  step("can't sign in before confirming");
  await page.goto(base + "/sign-in");
  await page.getByLabel("Email").locator("visible=true").fill("owner@example.test");
  await page.getByLabel("Password").locator("visible=true").fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("Confirm your email first").locator("visible=true").first().waitFor();

  step("the email link signs in and lands on setup");
  const verify = await lastEmail("owner@example.test");
  assert(/Confirm your email/.test(verify.subject), "verify subject");
  await page.goto(verify.links[0]);
  await page.getByRole("button", { name: "Confirm and continue" }).click();
  await page.waitForURL("**/setup");
  await page.goto(verify.links[0]);
  await page.getByRole("button", { name: "Confirm and continue" }).click();
  await page.getByText("This link has expired or was already used").locator("visible=true").first().waitFor();
  await page.goto(base + "/setup");

  step("S01 setup: submit empty shows an error, then create the company");
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.getByText("Enter your business name").locator("visible=true").first().waitFor();
  await page.getByLabel("Business name").locator("visible=true").fill("Test Workshop");
  await page.getByLabel("Time zone").locator("visible=true").selectOption("America/Chicago");
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.waitForURL(base + "/");
  await page.getByText("Test Workshop").locator("visible=true").first().waitFor();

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
  assert((await dialog.getByLabel("Display name").locator("visible=true").inputValue()) === "Maple Clinic", "typed name carried into the dialog");
  await dialog.getByLabel("Display name").locator("visible=true").press("Enter"); // focus starts in the name field; Enter submits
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
  assert(await itemDialog.getByLabel("Name").locator("visible=true").evaluate((el) => el === document.activeElement), "focus starts in the Name field");
  await itemDialog.getByLabel("Price").locator("visible=true").fill("400");
  await itemDialog.getByLabel("Price").locator("visible=true").press("Enter");
  await itemDialog.waitFor({ state: "hidden" });
  assert((await page.getByLabel("Line 1 rate").locator("visible=true").inputValue()) === "400.00", "rate filled from the new product");
  await page.getByLabel("Line 1 quantity").locator("visible=true").fill("2.5");
  await page.getByText("$1,000.00").locator("visible=true").first().waitFor();

  step("S21: save with the keyboard");
  await page.getByRole("button", { name: "Save", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  await page.getByRole("heading", { name: "Invoice 1001" }).waitFor();
  await page.getByText("Invoice 1001 saved").locator("visible=true").first().waitFor();
  const invoiceUrl = page.url().split("?")[0];

  step("S24: receive payment from the invoice, deposit straight to Checking");
  await page.getByRole("link", { name: "Receive payment" }).click();
  await page.waitForURL(/\/sales\/payments\/new\?customer=/);
  assert((await page.getByLabel("Amount received").locator("visible=true").inputValue()) === "1,000.00", "amount defaults to the invoice balance");
  await page.getByLabel("Deposit to").locator("visible=true").selectOption({ label: "Checking" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1/);
  await page.getByRole("link", { name: /Invoice 1001/ }).waitFor();

  step("invoice is paid, the sales list shows both");
  await page.goto(invoiceUrl);
  await page.getByText("Paid", { exact: true }).locator("visible=true").first().waitFor();
  await page.goto(base + "/sales");
  await page.getByRole("link", { name: /1001/ }).waitFor();
  assert((await page.locator("tbody tr:visible").count()) === 2, "invoice + payment listed");

  step("S40: profit and loss shows the income; the balance sheet balances");
  await page.goto(base + "/reports/profit-and-loss");
  await page.getByRole("cell", { name: /Service income/ }).waitFor();
  assert(await page.getByRole("row", { name: /Net income.*1,000\.00/ }).count() > 0, "net income 1,000");
  await page.goto(base + "/reports/balance-sheet");
  await page.getByRole("row", { name: /Total assets.*1,000\.00/ }).waitFor();
  assert((await page.getByText("These books don't balance").count()) === 0, "balance sheet balances");

  step("S02 home reflects it");
  await page.goto(base + "/");
  await page.getByText("Checking").locator("visible=true").first().waitFor();

  step("sign out from the account menu, sign back in with the password");
  await page.goto(base + "/");
  await page.getByRole("button", { name: "Your account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("**/sign-in");
  await page.goto(base + invoiceUrl.replace(base, ""));
  await page.waitForURL(/\/sign-in\?next=/);
  await page.getByLabel("Email").locator("visible=true").fill("owner@example.test");
  await page.getByLabel("Password").locator("visible=true").fill("wrong password!!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("don't match an account").locator("visible=true").first().waitFor();
  await page.getByLabel("Password").locator("visible=true").fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(invoiceUrl); // back where they were going
  await page.getByRole("heading", { name: "Invoice 1001" }).waitFor();

  step("a second user, in a separate browser, sees none of it");
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => problems.push(`p2 pageerror: ${e.message}`));
  await p2.goto(base + "/sign-up");
  await p2.getByLabel("Email").locator("visible=true").fill("other@example.test");
  await p2.getByLabel("Password").locator("visible=true").fill(PW);
  await p2.getByRole("button", { name: "Create account" }).click();
  await p2.waitForURL("**/check-email?for=sign-up");
  await p2.goto((await lastEmail("other@example.test")).links[0]);
  await p2.getByRole("button", { name: "Confirm and continue" }).click();
  await p2.waitForURL("**/setup");
  await p2.goto(invoiceUrl);
  await p2.waitForURL("**/setup"); // no company of their own yet, and none of the owner's
  await p2.getByLabel("Business name").locator("visible=true").fill("Other Business");
  await p2.getByRole("button", { name: "Create my books" }).click();
  await p2.waitForURL(base + "/");
  await p2.goto(invoiceUrl);
  await p2.getByText(/could not be found/i).locator("visible=true").first().waitFor();
  await p2.goto(base + "/sales");
  assert((await p2.getByText("Maple Clinic").count()) === 0, "other user can't see the owner's customer");

  step("magic link, then password reset signs out the other device");
  await p2.goto(base + "/sign-in"); // already signed in → home
  await p2.waitForURL(base + "/");
  const anon = await browser.newContext();
  const p3 = await anon.newPage();
  await p3.goto(base + "/sign-in/link");
  await p3.getByLabel("Email").locator("visible=true").fill("other@example.test");
  await p3.getByRole("button", { name: "Send me a link" }).click();
  await p3.waitForURL("**/check-email?for=sign-in");
  await p3.goto((await lastEmail("other@example.test")).links[0]);
  await p3.getByRole("button", { name: "Sign in" }).click();
  await p3.waitForURL(base + "/");
  await p3.goto(base + "/forgot-password");
  await p3.getByLabel("Email").locator("visible=true").fill("other@example.test");
  await p3.getByRole("button", { name: "Send reset link" }).click();
  await p3.waitForURL("**/check-email?for=reset");
  await p3.goto((await lastEmail("other@example.test")).links[0]);
  await p3.locator("input[name=password]:visible").fill("a brand new password");
  await p3.getByLabel("Type it again").locator("visible=true").fill("a brand new password");
  await p3.getByRole("button", { name: "Save and sign in" }).click();
  await p3.waitForURL(base + "/");
  await p2.goto(base + "/sales");
  await p2.waitForURL(/\/sign-in/); // the phone was signed out by the reset
  assert(/password was changed/.test((await lastEmail("other@example.test")).subject), "change notice sent");

  step("delete the second account: books erased, can't sign in again");
  await p3.goto(base + "/account");
  await p3.getByText("permanently erases Other Business").locator("visible=true").first().waitFor();
  await p3.getByLabel("Your password").locator("visible=true").fill("a brand new password");
  await p3.getByLabel("Type DELETE to confirm").locator("visible=true").fill("DELETE");
  await p3.getByRole("button", { name: "Delete my account" }).click();
  await p3.waitForURL("**/sign-in?deleted=1");
  await p3.getByLabel("Email").locator("visible=true").fill("other@example.test");
  await p3.getByLabel("Password").locator("visible=true").fill("a brand new password");
  await p3.getByRole("button", { name: "Sign in" }).click();
  await p3.getByText("don't match an account").locator("visible=true").first().waitFor();
  await ctx2.close();
  await anon.close();

  step("the owner's books are untouched");
  await page.goto(base + "/sales");
  await page.getByRole("link", { name: /1001/ }).waitFor();

  step("unknown invoice id shows the not-found page, not a crash");
  // with streaming (Partial Prerender) the shell is already sent with 200; notFound() then renders the 404 UI
  await page.goto(base + "/sales/invoices/00000000-0000-4000-8000-0000000000ff");
  await page.getByText(/could not be found/i).locator("visible=true").first().waitFor();
  await page.goto(base + "/sales/invoices/not-a-real-id");
  await page.getByText(/could not be found/i).locator("visible=true").first().waitFor();
  problems.splice(0, problems.length, ...problems.filter((p) => !p.includes("404")));

  await browser.close();
} catch (e) {
  let i = 0;
  for (const c of browser.contexts()) for (const pg of c.pages()) {
    await pg.screenshot({ path: `test/e2e/failure${i ? "-" + i : ""}.png`, fullPage: true }).catch(() => {});
    console.error(`failure${i ? "-" + i : ""}.png: ${pg.url()}`);
    i++;
  }
  await browser.close();
  console.error(e);
  process.exit(1);
}

if (problems.length) {
  console.error("Problems:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("slice ok");
