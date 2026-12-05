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
let server: ChildProcess | undefined;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "levelstone-online-money-"));
  const env = { ...process.env, PGLITE_DIR: path.join(dir, "db"), DATABASE_URL: "", SUPABASE_URL: "", POSTMARK_SERVER_TOKEN: "", FILES_DIR: path.join(dir, "files"), DATA_ENCRYPTION_KEY: KEY, BETA_MAX_COMPANIES: "none" };
  const tsx = (script: string, extra: Record<string, string>) =>
    execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "--conditions=react-server", script], { env: { ...env, ...extra }, stdio: "ignore" });
  tsx("scripts/seed.ts", { SEED_EMAIL: OWNER.email, SEED_PASSWORD: OWNER.password });
  tsx("e2e/support/online-money-db.ts", { OM_TOKEN: TOKEN });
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
