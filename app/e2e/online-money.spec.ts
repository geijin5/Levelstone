import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, expectAccessible, expectNoSideScroll } from "./fixtures";

// Card payments and bank connections when they're switched on (OM-*). The main e2e server has no
// Stripe or Plaid keys, so this spec starts its own with placeholder keys and books that already
// have a Stripe account and a bank connection. Nothing here calls Stripe or Plaid: the steps that
// would (opening Checkout or Plaid Link) are covered by unit tests with fakes.

const PORT = 3530;
const BASE = `http://localhost:${PORT}`;
const KEY = "ZTJlLW9ubHktZmllbGQta2V5LW5vdC1hLXNlY3JldCE=";
const OWNER = { email: "owner@example.test", password: "e2e-owner-password" };
const TOKEN = "OmE2eOnlyInvoiceLinkToken_0123456789abcdefghij";

let dir = "";
const ids = (): { payment: string; refund: string; dispute: string; invoice: string; lostInvoice: string; lostBalance: number } => JSON.parse(fs.readFileSync(path.join(dir, "ids.json"), "utf8"));
let server: ChildProcess | undefined;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "levelstone-online-money-"));
  const env = { ...process.env, PGLITE_DIR: path.join(dir, "db"), DATABASE_URL: "", SUPABASE_URL: "", POSTMARK_SERVER_TOKEN: "", FILES_DIR: path.join(dir, "files"), DATA_ENCRYPTION_KEY: KEY, BETA_MAX_COMPANIES: "none" };
  const tsx = (script: string, extra: Record<string, string>) =>
    execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "--conditions=react-server", script], { env: { ...env, ...extra }, stdio: "ignore" });
  tsx("scripts/seed.ts", { SEED_EMAIL: OWNER.email, SEED_PASSWORD: OWNER.password });
  tsx("e2e/support/online-money-db.ts", { OM_TOKEN: TOKEN, OM_OUT: path.join(dir, "ids.json") });
  server = spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], {
    env: {
      ...env, APP_URL: BASE, EMAIL_TRANSPORT: "outbox", OUTBOX_DIR: path.join(dir, "outbox"),
      // placeholders: present so the features are on, never valid, never used to call out
      STRIPE_SECRET_KEY: "sk_test_e2e_placeholder_not_a_key", PLAID_CLIENT_ID: "e2e-placeholder", PLAID_SECRET: "e2e-placeholder", PLAID_ENV: "sandbox",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/sign-in`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the online-money server didn't start");
});

test.afterAll(async () => {
  server?.kill();
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(dir, { recursive: true, force: true });
});

async function signIn(page: import("@playwright/test").Page) {
  await page.goto(`${BASE}/sign-in`);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
}

test("OM-1 the customer's invoice page has a Pay button for the open balance", async ({ page }) => {
  await page.goto(`${BASE}/pay/${TOKEN}`);
  const pay = page.getByRole("button", { name: /^Pay \$[\d,]+\.\d\d$/ });
  await expect(pay).toBeVisible();
  const due = await page.getByText("Amount due").locator("xpath=following-sibling::p[1]").innerText();
  await expect(pay).toHaveText(`Pay ${due}`);
  await expect(page.getByRole("main").getByText("Secure checkout by Stripe")).toBeVisible();
  await expect(page.getByText(/Online payment isn’t switched on/)).toHaveCount(0);
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSideScroll(page);
});

test("OM-2 back from Stripe, the page thanks them and doesn't offer to take the money twice", async ({ page }) => {
  await page.goto(`${BASE}/pay/${TOKEN}?paid=1`);
  await expect(page.getByRole("main").getByText("Thank you, your payment is going through")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay / })).toHaveCount(0);
});

test("OM-3 the admin sees card payments on, and turning the Pay button off removes it from invoices", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/settings`);
  await page.getByRole("link", { name: "Card payments" }).click();
  await expect(page).toHaveURL(/\/settings\/payments$/);
  await expect(page.getByRole("main").getByText("You’re taking card payments")).toBeVisible();
  await expect(page.getByRole("main").getByText(/takes nothing/)).toBeVisible();
  await expectAccessible(page);
  const toggle = page.getByRole("checkbox", { name: "Show a Pay button on invoices" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(page.getByText("Pay button off").first()).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await page.goto(`${BASE}/pay/${TOKEN}`);
  await expect(page.getByRole("button", { name: /^Pay / })).toHaveCount(0);
  await expect(page.getByRole("main").getByText(/Online payment isn’t switched on/)).toBeVisible();
  // back on, for the steps after
  await page.goto(`${BASE}/settings/payments`);
  await page.getByRole("checkbox", { name: "Show a Pay button on invoices" }).click();
  await expect(page.getByText("Pay button on").first()).toBeVisible();
});

test("OM-4 a bank that needs signing in again is flagged in Banking, and its connection says what to do", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/banking`);
  await expect(page.getByRole("main").getByText("Riverside Test Bank needs attention")).toBeVisible();
  await page.getByRole("link", { name: "Bank connections" }).first().click();
  await expect(page).toHaveURL(/\/banking\/connections$/);
  const bank = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Riverside Test Bank" }) });
  await expect(bank.getByText("Needs you to sign in", { exact: true })).toBeVisible();
  await expect(bank.getByRole("button", { name: "Sign in to Riverside Test Bank again" })).toBeVisible();
  await expect(bank.getByRole("link", { name: "Checking" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect another bank" })).toBeVisible();
  await expect(page.getByRole("main").getByText(/your bank password never reaches us/)).toBeVisible();
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSideScroll(page);
});

test("OM-5 disconnecting asks first, and Cancel leaves the connection alone", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/banking/connections`);
  await page.getByRole("button", { name: "Disconnect Riverside Test Bank" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Disconnect Riverside Test Bank?" });
  await expect(dialog.getByText(/Every line already brought in stays/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused(); // destructive: Enter doesn't disconnect
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Riverside Test Bank" })).toBeVisible();
  // disconnecting for real removes the item at Plaid: covered by unit tests with a fake Plaid
});

test("OM-6 a refund from Stripe shows on its payment and on its own page, and can't be changed here", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/sales/payments/${ids().payment}`);
  const main = page.getByRole("main");
  await expect(main.getByText("Part of this payment was taken back")).toBeVisible();
  await main.getByRole("region", { name: "Refunds and disputes" }).getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/sales/refunds/${ids().refund}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Refund" })).toBeVisible();
  await expect(main.getByText("Refunded through Stripe")).toBeVisible();
  await expect(main.getByText("$25.00").first()).toBeVisible();
  await expect(main.getByText(/open again for \$25\.00/)).toBeVisible();
  await expect(main.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
  await expect(main.getByRole("button", { name: /Void|Delete|More actions/ })).toHaveCount(0);
  await expectAccessible(page);
  // the invoice owes the refunded and disputed parts again
  await page.goto(`${BASE}/sales/invoices/${ids().invoice}`);
  await expect(main.locator("section", { has: page.getByRole("heading", { name: "Balance due" }) })).toContainText("$35.00");
});

test("OM-7 Settings shows where fees and payouts go, lets the admin change it, and lists payouts", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/settings/payments`);
  const main = page.getByRole("main");
  const payout = main.getByLabel("Stripe pays out to");
  const fees = main.getByLabel("Stripe’s fees go to");
  await expect(payout).toHaveValue(/.+/);
  await expect(fees.locator("option:checked")).toHaveText("Bank and card fees");
  await payout.selectOption({ label: "Savings" });
  await main.getByRole("button", { name: "Save accounts" }).click();
  await expect(page.getByText("Saved").first()).toBeVisible();
  await page.reload();
  await expect(main.getByLabel("Stripe pays out to").locator("option:checked")).toHaveText("Savings");
  const payouts = main.getByRole("table").first();
  await expect(payouts).toContainText("$512.34");
  await expect(payouts).toContainText("$502.34");
  await expect(payouts.first()).toContainText("plus 1 other Stripe item to file yourself");
  await expect(payouts.first()).toContainText("Sent back by the bank: The bank account has been closed.");
  const disputes = main.getByRole("table").nth(1);
  await expect(disputes).toContainText("Needs your response in Stripe");
  await expect(disputes).toContainText("Respond by");
  await expect(disputes).toContainText("$10.00");
  await expect(disputes).toContainText("Lost");
  await expect(disputes.getByRole("button", { name: /^Write off \$40\.00 on Invoice/ })).toBeVisible();
  await expectAccessible(page);
});

test("OM-9 a card dispute shows as a dispute, says what to do, and can't be changed here", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/sales/refunds/${ids().dispute}`);
  const main = page.getByRole("main");
  await expect(page.getByRole("heading", { level: 1, name: "Card dispute" })).toBeVisible();
  await expect(main.getByText("Taken back by a card dispute")).toBeVisible();
  await expect(main.getByRole("region", { name: "Disputed payment" }).getByRole("link")).toHaveCount(1);
  await expect(main.getByRole("button", { name: /Void|Delete|More actions/ })).toHaveCount(0);
  await expectAccessible(page);
});

test("OM-10 after a lost dispute the invoice says so, and writing it off closes it with a credit memo", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/sales/invoices/${ids().lostInvoice}`);
  const main = page.getByRole("main");
  const balance = main.locator("section", { has: page.getByRole("heading", { name: "Balance due" }) });
  await expect(balance).toContainText("$40.00");
  await expect(main.getByText("A card dispute on this invoice was lost")).toBeVisible();
  await expectAccessible(page);
  await main.getByRole("button", { name: /^Write off \$40\.00/ }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("credit memo against Bad debts");
  await dialog.getByRole("button", { name: "Write off" }).click();
  await expect(page.getByText("Written off").first()).toBeVisible();
  await expect(balance).toContainText("$0.00");
  await expect(main.getByText("A card dispute on this invoice was lost")).toHaveCount(0);
  // the credit memo it made explains itself and can't be edited, only voided
  await main.getByRole("region", { name: "Payments and credits" }).getByRole("link", { name: /Credit memo/ }).click();
  await expect(main.getByText("Written off after a lost card dispute")).toBeVisible();
  await expect(main.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
  await expect(main.getByText("Bad debts").first()).toBeVisible();
});

test("OM-8 back from a bank's own sign-in with nothing to pick up, the page says so and offers a way back", async ({ page }) => {
  await signIn(page);
  await page.goto(`${BASE}/banking/connections/oauth?oauth_state_id=e2e-not-started-here`);
  const main = page.getByRole("main");
  await expect(main.getByText("This bank sign-in can’t be picked up here")).toBeVisible();
  await main.getByRole("link", { name: "Start again" }).click();
  await expect(page).toHaveURL(/\/banking\/connections$/);
});
