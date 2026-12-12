// Screenshots of the built screens for replica-diff, at 1440 and 390 wide. Fails on console errors.
//   npm run build && node scripts/screens.mjs
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const out = path.resolve("..", "replica", "clone-screens");
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "levelstone-shots-"));
const problems = [];

const PASSWORD = "screenshot-password-1";
const seed = (dbDir, extra = {}) => execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "--conditions=react-server", "scripts/seed.ts"], { env: { ...process.env, PGLITE_DIR: dbDir, FILES_DIR: path.join(dbDir, "..", "files"), SEED_PASSWORD: PASSWORD, DATABASE_URL: "", DATA_ENCRYPTION_KEY: "ZTJlLW9ubHktZmllbGQta2V5LW5vdC1hLXNlY3JldCE=", BETA_MAX_COMPANIES: "none", ...extra }, stdio: "inherit" });

async function server(dbDir, port) {
  const p = spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port)], { env: { ...process.env, PGLITE_DIR: dbDir, DATABASE_URL: "", SUPABASE_URL: "", FILES_DIR: path.join(dbDir, "..", "files"), DATA_ENCRYPTION_KEY: "ZTJlLW9ubHktZmllbGQta2V5LW5vdC1hLXNlY3JldCE=", BETA_MAX_COMPANIES: "none", EMAIL_TRANSPORT: "outbox", OUTBOX_DIR: path.join(dbDir, "..", "outbox"), APP_URL: `http://localhost:${port}` }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { await fetch(`http://localhost:${port}/setup`); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  return p;
}

/** a browser context signed in as the seeded demo user */
async function signedIn(browser, base) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(base + "/sign-in");
  await page.locator("input[name=email]:visible").fill("demo@example.test");
  await page.locator("input[name=password]:visible").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
  await page.close();
  return ctx;
}

async function shoot(ctx, base, id, url, prep) {
  for (const [w, suffix] of [[1440, ""], [390, "-390"]]) {
    const page = await ctx.newPage();
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
    page.on("console", (m) => { if (m.type() === "error") problems.push(`${id}@${w}: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`${id}@${w}: ${e.message}`));
    await page.goto(base + url, { waitUntil: "networkidle" });
    if (prep) await prep(page);
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) problems.push(`${id}@${w}: page scrolls sideways by ${overflow}px`);
    await page.screenshot({ path: path.join(out, `${id}${suffix}.png`), fullPage: true });
    await page.close();
  }
  console.log("·", id, url);
}

const browser = await chromium.launch({ channel: process.env.BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
// 1) a user with no company yet: S01, and the signed-out pages
const emptyDir = path.join(tmp, "empty", "db");
seed(emptyDir, { SEED_EMPTY: "1" });
let s = await server(emptyDir, 3301);
const anon = await browser.newContext();
await shoot(anon, "http://localhost:3301", "welcome", "/");
await shoot(anon, "http://localhost:3301", "privacy", "/privacy");
await shoot(anon, "http://localhost:3301", "terms", "/terms");
{
  const og = await fetch("http://localhost:3301/opengraph-image");
  if (!og.ok) problems.push(`opengraph-image: ${og.status}`);
  else fs.writeFileSync(path.join(out, "og-image.png"), Buffer.from(await og.arrayBuffer()));
}
await shoot(anon, "http://localhost:3301", "auth-sign-in", "/sign-in");
await shoot(anon, "http://localhost:3301", "auth-sign-up", "/sign-up");
await shoot(anon, "http://localhost:3301", "auth-check-email", "/check-email?for=sign-up");
await shoot(anon, "http://localhost:3301", "auth-reset", "/reset-password?token=x");
await anon.close();
const fresh = await signedIn(browser, "http://localhost:3301");
await shoot(fresh, "http://localhost:3301", "S01", "/setup");
await fresh.close();
s.kill();
// 2) seeded database: everything else
const seeded = path.join(tmp, "seeded", "db");
seed(seeded);
s = await server(seeded, 3302);
const base = "http://localhost:3302";
const ctx = await signedIn(browser, base);
const probe = await ctx.newPage();
await probe.goto(base + "/sales?status=overdue");
const invoiceHref = await probe.locator('tbody a[href^="/sales/invoices/"]').first().getAttribute("href");
await probe.goto(base + "/sales/customers");
const payHref = await probe.getByRole("link", { name: /Receive payment/ }).nth(1).getAttribute("href");
await probe.goto(base + "/sales?type=payment", { waitUntil: "networkidle" });
const savedPayHref = await probe.locator('tbody a[href^="/sales/payments/"]').first().getAttribute("href");
await probe.goto(base + "/accounting/accounts");
const registerHref = await probe.getByRole("link", { name: "Checking", exact: true }).getAttribute("href");
// M3: a customer page, and an invoice sent to them so there's a customer-view link
await probe.goto(base + "/sales/customers");
const customerHref = await probe.locator('tbody a[href^="/sales/customers/"]').first().getAttribute("href");
await probe.goto(base + invoiceHref);
await probe.getByRole("button", { name: /^Send/ }).click();
await probe.getByRole("dialog").getByLabel(/^To/).fill("billing@example.test");
await probe.getByRole("dialog").getByRole("button", { name: "Send" }).click();
await probe.getByRole("dialog").waitFor({ state: "hidden" });
const outDir = path.join(seeded, "..", "outbox");
const sent = fs.readdirSync(outDir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(outDir, f), "utf8"))).find((m) => m.tag === "invoice");
const payLink = new URL(sent.links.find((l) => l.includes("/pay/"))).pathname;
await probe.close();
await shoot(ctx, base, "S02", "/");
await shoot(ctx, base, "S13", "/accounting/accounts");
await shoot(ctx, base, "S16", "/sales/customers");
await shoot(ctx, base, "S21", "/sales/invoices/new");
await shoot(ctx, base, "S21-view", invoiceHref);
await shoot(ctx, base, "S24", payHref);
await shoot(ctx, base, "S24-edit", savedPayHref + "/edit");
await shoot(ctx, base, "S27", "/sales");
await shoot(ctx, base, "S39", "/reports");
await shoot(ctx, base, "S40", "/reports/profit-and-loss?preset=last-fy".replace("last-fy", "this-fy"));
await shoot(ctx, base, "S40-balance-sheet", "/reports/balance-sheet");
await shoot(ctx, base, "S40-general-ledger", "/reports/general-ledger?preset=this-month");
await shoot(ctx, base, "S40-trial-balance", "/reports/trial-balance");
await shoot(ctx, base, "S40-ar-aging", "/reports/ar-aging");
await shoot(ctx, base, "S40-ap-aging-detail", "/reports/ap-aging?view=detail");
await shoot(ctx, base, "S40-cash", "/reports/profit-and-loss?basis=cash");
await shoot(ctx, base, "S14", "/accounting/accounts/new");
await shoot(ctx, base, "S15", registerHref);
await shoot(ctx, base, "S35", "/accounting/journal-entries/new");
await shoot(ctx, base, "S36", "/accounting/transfers/new");
await shoot(ctx, base, "S43", "/settings");
await shoot(ctx, base, "S46", "/settings/audit-log");
await shoot(ctx, base, "S17", customerHref);
await shoot(ctx, base, "S18", "/sales/customers/new");
await shoot(ctx, base, "S19", "/sales/products");
await shoot(ctx, base, "S20", "/sales/products/new");
await shoot(ctx, base, "S21-edit", invoiceHref + "/edit");
await shoot(ctx, base, "S25", "/sales/receipts/new");
await shoot(ctx, base, "S26", "/sales/credit-memos/new");
await shoot(ctx, base, "S37", "/sales/deposits/new");
await shoot(ctx, base, "S27-filtered", "/sales?type=invoice&status=open");
// M4 purchases: the seeded vendors, bills and expenses
{
  const p = await ctx.newPage();
  await p.goto(base + "/expenses/vendors", { waitUntil: "networkidle" });
  const vendorHref = await p.getByRole("link", { name: /^Ćurić Paper/ }).first().getAttribute("href");
  await p.goto(base + "/expenses?type=bill", { waitUntil: "networkidle" });
  const billHref = await p.getByRole("table").getByRole("link").first().getAttribute("href");
  await p.goto(base + "/expenses?type=bill_payment", { waitUntil: "networkidle" });
  const payHref2 = await p.getByRole("table").getByRole("link").first().getAttribute("href");
  await p.goto(base + "/expenses?type=expense", { waitUntil: "networkidle" });
  const expenseHref = await p.getByRole("table").getByRole("link").first().getAttribute("href");
  await p.close();
  await shoot(ctx, base, "S28", "/expenses/vendors");
  await shoot(ctx, base, "S29", vendorHref);
  await shoot(ctx, base, "S29-edit", vendorHref + "/edit");
  await shoot(ctx, base, "S30", "/expenses/bills/new");
  await shoot(ctx, base, "S30-view", billHref);
  await shoot(ctx, base, "S30-edit", billHref + "/edit");
  await shoot(ctx, base, "S31", "/expenses/pay-bills", async (pg) => { await pg.getByRole("checkbox", { name: /^Ćurić/ }).first().check(); });
  await shoot(ctx, base, "S31-view", payHref2);
  await shoot(ctx, base, "S31-edit", payHref2 + "/edit");
  await shoot(ctx, base, "S32", "/expenses/expenses/new");
  await shoot(ctx, base, "S32-list", "/expenses");
  await shoot(ctx, base, "S32-edit", expenseHref + "/edit");
  await shoot(ctx, base, "S33", "/expenses/vendor-credits/new");
  await shoot(ctx, base, "S52", "/settings/lists/attachments");
}
{
  const stranger = await browser.newContext();
  await shoot(stranger, base, "S22", payLink);
  await stranger.close();
}
// M5 banking: the seeded statements, a rule, one line filed and one excluded
{
  const csv = path.join(tmp, "statement.csv");
  fs.writeFileSync(csv, ["Posting date,Details,Debit,Credit", "11/30/2026,HARDWARE STORE 220,38.16,", "12/01/2026,CLIENT TRANSFER,,900.00", ""].join(String.fromCharCode(10)));
  await shoot(ctx, base, "S05", "/banking");
  await shoot(ctx, base, "S05-open", "/banking", async (pg) => { await pg.getByRole("button", { name: /^Review: COFFEE ROASTERS/ }).click(); });
  await shoot(ctx, base, "S05-categorized", "/banking?tab=categorized");
  await shoot(ctx, base, "S07", "/banking/upload");
  await shoot(ctx, base, "S07-map", "/banking/upload", async (pg) => {
    await pg.getByLabel("Account", { exact: true }).selectOption({ label: "Checking" });
    await pg.locator("input[type=file]").setInputFiles(csv);
    await pg.getByRole("button", { name: "Next" }).click();
    await pg.getByRole("heading", { name: /what each column holds/ }).waitFor();
  });
  await shoot(ctx, base, "S08", "/banking/rules");
  await shoot(ctx, base, "S08-new", "/banking/rules/new");
}
// M6 reconcile: a finished card statement and checking in progress
{
  const p = await ctx.newPage();
  await p.goto(base + "/reconcile", { waitUntil: "networkidle" });
  const resume = await p.getByRole("link", { name: /^Resume: statement ending/ }).first().getAttribute("href");
  await p.goto(base + "/reconcile/history", { waitUntil: "networkidle" });
  const report = await p.getByRole("table").getByRole("link").first().getAttribute("href");
  await p.close();
  await shoot(ctx, base, "S10", "/reconcile");
  await shoot(ctx, base, "S11", resume);
  await shoot(ctx, base, "S11-finish", resume, async (pg) => { await pg.getByRole("button", { name: "Finish now" }).click(); await pg.getByRole("dialog").waitFor(); });
  await shoot(ctx, base, "S12", "/reconcile/history");
  await shoot(ctx, base, "S12-report", report);
}
// edit after saving, the last of it: a transfer and a journal entry made here, after every report
// shot, so those stay as they were
{
  const p = await ctx.newPage();
  await p.goto(base + "/accounting/transfers/new", { waitUntil: "networkidle" });
  await p.getByLabel("From").selectOption({ label: "Checking" });
  await p.getByLabel("To").selectOption({ label: "Savings" });
  await p.getByLabel("Amount").fill("750.00");
  await p.getByLabel("Memo").fill("Set aside for quarterly taxes");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL(/transfers\/[0-9a-f-]{36}\?saved=1/);
  const transferHref = new URL(p.url()).pathname;
  await p.goto(base + "/accounting/journal-entries/new", { waitUntil: "networkidle" });
  const account = async (n, name) => {
    await p.getByRole("combobox", { name: `Line ${n} account` }).click();
    await p.keyboard.type(name);
    await p.getByRole("option", { name: new RegExp(`^([0-9]+ )?${name}`) }).first().click();
  };
  await account(1, "Prepaid expenses");
  await p.getByLabel("Line 1 debit").fill("1200.00");
  await p.getByLabel("Line 1 description").fill("Annual software plan, paid ahead");
  await account(2, "Checking");
  await p.getByLabel("Memo").fill("Twelve months of the design suite, to expense monthly");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL(/journal-entries\/[0-9a-f-]{36}\?saved=1/);
  const jeHref = new URL(p.url()).pathname;
  await p.close();
  await shoot(ctx, base, "S35-view", jeHref);
  await shoot(ctx, base, "S35-edit", jeHref + "/edit");
  await shoot(ctx, base, "S36-view", transferHref);
  await shoot(ctx, base, "S36-edit", transferHref + "/edit");

  // sales finishing: a draft invoice, and the customer form with the exemption open
  const q = await ctx.newPage();
  await q.goto(base + "/sales/invoices/new", { waitUntil: "networkidle" });
  const choose = async (combo, text) => {
    await q.getByRole("combobox", { name: combo }).click();
    await q.keyboard.type(text);
    await q.getByRole("option", { name: new RegExp(`^${text}`) }).first().click();
  };
  await choose("Customer", "Oak Street Bakery");
  await choose("Line 1 product or service", "Design hours");
  await q.getByLabel("Line 1 quantity").fill("6");
  await q.getByRole("button", { name: "Save draft" }).click();
  await q.waitForURL(/invoices\/[0-9a-f-]{36}\?saved=1/);
  const draftHref = new URL(q.url()).pathname;
  await q.close();
  await shoot(ctx, base, "S21-draft", draftHref);
  await shoot(ctx, base, "S21-draft-edit", draftHref + "/edit");
  await shoot(ctx, base, "S18-exempt", "/sales/customers/new", async (page) => {
    await page.getByLabel("Display name").fill("Riverside Community Arts");
    await page.getByRole("checkbox", { name: /doesn’t pay sales tax/ }).check();
    await page.getByLabel(/Why they’re exempt/).selectOption({ label: "Nonprofit organization" });
    await page.getByLabel("Certificate or permit number").fill("NP-40417");
  });
  // accounting finishing: the register's add panel, an opening balance on a new vendor
  await shoot(ctx, base, "S15-add", registerHref + "?add=1");
  await shoot(ctx, base, "S29-opening", "/expenses/vendors/new", async (page) => {
    await page.getByLabel("Display name").fill("Harbor Print Supply");
    await page.getByLabel("Amount owed").fill("1,840.00");
    // filling a field near the bottom scrolls the window; a full-page shot taken there draws
    // the fixed header and sidebar mid-page
    await page.evaluate(() => window.scrollTo(0, 0));
  });
  // attachments finishing: a file on an invoice, and one waiting on a new expense until it's saved
  const scan = { name: "signed-estimate-harbor-dental.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(180_000, 0x20)]) };
  await shoot(ctx, base, "S21-attachments", invoiceHref, async (page) => {
    if (await page.getByRole("link", { name: scan.name }).count()) return;
    await page.locator("input[type=file]").setInputFiles(scan);
    await page.getByRole("link", { name: scan.name }).waitFor();
  });
  await shoot(ctx, base, "S32-files", "/expenses/expenses/new", async (page) => {
    await page.locator("input[type=file]").setInputFiles({ ...scan, name: "receipt-paper-and-toner-2026-12-02.pdf" });
    await page.getByText(/1 of 1 uploaded/).waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
  });
}
await shoot(ctx, base, "stub", "/banking/receipts");
// card payments and the Square connection, as they look without Stripe or Square keys (the screenshot server has none)
await shoot(ctx, base, "S06", "/banking/connections");
await shoot(ctx, base, "S43-payments", "/settings/payments");
await shoot(ctx, base, "account", "/account");
await browser.close();
s.kill();
fs.rmSync(tmp, { recursive: true, force: true });
if (problems.length) { console.error("Problems:\n" + problems.join("\n")); process.exit(1); }
console.log("screens ok →", out);
