import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, expectAccessible } from "./fixtures";

// The beta cap from the visitor's side (BF-*). The main e2e server runs with no cap, so this spec
// starts its own on another port: a fresh database with one business and BETA_MAX_COMPANIES=1
// (full), plus one confirmed user who hasn't set up books yet.

const PORT = 3520;
const BASE = `http://localhost:${PORT}`;
const KEY = "ZTJlLW9ubHktZmllbGQta2V5LW5vdC1hLXNlY3JldCE=";
const WAITING = { email: "waiting@example.test", password: "e2e-waiting-password" };

let dir = "";
let server: ChildProcess | undefined;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "levelstone-beta-full-"));
  const env = { ...process.env, PGLITE_DIR: path.join(dir, "db"), DATABASE_URL: "", SUPABASE_URL: "", POSTMARK_SERVER_TOKEN: "", FILES_DIR: path.join(dir, "files"), DATA_ENCRYPTION_KEY: KEY };
  const tsx = (script: string, extra: Record<string, string>) =>
    execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "--conditions=react-server", script], { env: { ...env, ...extra }, stdio: "ignore" });
  tsx("scripts/seed.ts", { SEED_EMAIL: "owner@example.test", SEED_PASSWORD: "e2e-owner-password", BETA_MAX_COMPANIES: "none" });
  tsx("e2e/support/beta-full-db.ts", { BF_EMAIL: WAITING.email, BF_PASSWORD: WAITING.password });
  server = spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], {
    env: { ...env, APP_URL: BASE, EMAIL_TRANSPORT: "outbox", OUTBOX_DIR: path.join(dir, "outbox"), BETA_MAX_COMPANIES: "1", SUPPORT_EMAIL: "hello@levelstone.example" },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/sign-in`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the beta-full server didn't start");
});

test.afterAll(async () => {
  server?.kill();
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("BF-1 while the beta is full, sign-up says so instead of taking an account", async ({ page }) => {
  await page.goto(`${BASE}/sign-up`);
  await expect(page.getByRole("heading", { name: "The beta is full" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "hello@levelstone.example" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Sign in" }).last().click();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("BF-2 someone who signed up before it filled keeps their account, and setup explains the wait", async ({ page }) => {
  await page.goto(`${BASE}/sign-in`);
  await page.getByLabel("Email").fill(WAITING.email);
  await page.getByLabel("Password").fill(WAITING.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByText("The beta is full")).toBeVisible();
  await expect(page.getByText(/Your account is kept/)).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveCount(0);
  await expectAccessible(page);
});

test("BF-3 people already in the beta are unaffected", async ({ page }) => {
  await page.goto(`${BASE}/sign-in`);
  await page.getByLabel("Email").fill("owner@example.test");
  await page.getByLabel("Password").fill("e2e-owner-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/(sign-in|setup)/);
  await expect(page.getByRole("banner").getByText("Beta", { exact: true })).toBeVisible();
});
