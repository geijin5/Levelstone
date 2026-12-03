// Screenshots of the built screens for replica-diff, at 1440 and 390 wide. Fails on console errors.
//   npm run build && node scripts/screens.mjs
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const out = path.resolve("..", "clone-screens");
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-shots-"));
const problems = [];

async function server(dbDir, port) {
  const p = spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port)], { env: { ...process.env, PGLITE_DIR: dbDir }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { await fetch(`http://localhost:${port}/setup`); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  return p;
}

async function shoot(browser, base, id, url, prep) {
  for (const [w, suffix] of [[1440, ""], [390, "-390"]]) {
    const page = await browser.newPage({ viewport: { width: w, height: w === 390 ? 844 : 900 } });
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
// 1) empty database: S01
const emptyDir = path.join(tmp, "empty");
let s = await server(emptyDir, 3301);
await shoot(browser, "http://localhost:3301", "S01", "/setup");
s.kill();
// 2) seeded database: everything else
const seeded = path.join(tmp, "seeded");
execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "scripts/seed.ts"], { env: { ...process.env, PGLITE_DIR: seeded }, stdio: "inherit" });
s = await server(seeded, 3302);
const base = "http://localhost:3302";
const probe = await browser.newPage();
await probe.goto(base + "/sales?status=overdue");
const invoiceHref = await probe.locator('tbody a[href^="/sales/invoices/"]').first().getAttribute("href");
await probe.goto(base + "/sales/customers");
const payHref = await probe.getByRole("link", { name: /Receive payment/ }).nth(1).getAttribute("href");
await probe.close();
await shoot(browser, base, "S02", "/");
await shoot(browser, base, "S13", "/accounting/accounts");
await shoot(browser, base, "S16", "/sales/customers");
await shoot(browser, base, "S21", "/sales/invoices/new");
await shoot(browser, base, "S21-view", invoiceHref);
await shoot(browser, base, "S24", payHref);
await shoot(browser, base, "S27", "/sales");
await shoot(browser, base, "S39", "/reports");
await shoot(browser, base, "S40", "/reports/profit-and-loss?preset=last-fy".replace("last-fy", "this-fy"));
await shoot(browser, base, "S40-balance-sheet", "/reports/balance-sheet");
await shoot(browser, base, "stub", "/banking");
await browser.close();
s.kill();
fs.rmSync(tmp, { recursive: true, force: true });
if (problems.length) { console.error("Problems:\n" + problems.join("\n")); process.exit(1); }
console.log("screens ok →", out);
