import fs from "node:fs";
import path from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { USERS } from "./global-setup";

export { expect, USERS };

/**
 * Every test fails on a console error, an uncaught page error, or any 5xx response.
 * Expected 404s (not-found pages) are the only console noise allowed.
 */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error" && !/status of 404/.test(m.text())) problems.push(`console: ${m.text()}`);
      });
      page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
      page.on("response", (r) => { if (r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
      await use();
      expect(problems, "console errors, page errors or 5xx responses").toEqual([]);
    },
    { auto: true },
  ],
});

/** a signed-in page for one of the seeded users */
export const asDemo = { storageState: USERS.demo.state };
export const asSecond = { storageState: USERS.second.state };
export const asViewer = { storageState: USERS.viewer.state };
export const asStaff = { storageState: USERS.staff.state };

/** WCAG 2.1 A/AA scan of what's on screen now */
export async function expectAccessible(page: Page) {
  // after a client-side navigation the new page's <title> lands a moment after its content
  await expect(page).toHaveTitle(/\S/);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const summary = r.violations.map((v) => `${v.impact} ${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, `axe on ${page.url()}`).toEqual([]);
}

export async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(1);
}

const OUTBOX = path.resolve("e2e", ".outbox");
/** newest captured email to this address (the e2e server writes them as JSON) */
export async function lastEmail(to: string): Promise<{ subject: string; text: string; links: string[] }> {
  for (let i = 0; i < 50; i++) {
    const files = fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).filter((f) => f.endsWith(".json")).sort().reverse() : [];
    for (const f of files) {
      const m = JSON.parse(fs.readFileSync(path.join(OUTBOX, f), "utf8"));
      if (m.to === to) return m;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no email to ${to}`);
}

let n = 0;
/** a unique address per call, so specs can sign up without colliding */
export const freshEmail = (tag: string) => `${tag}-${Date.now().toString(36)}-${++n}@example.test`;

/** sign up through the UI and confirm via the captured email; ends on /setup */
export async function signUpAndConfirm(page: Page, email: string, password = "a long e2e password") {
  // each test sign-up comes from its own address, so the suite doesn't trip the 10-per-hour sign-up limit
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` });
  await page.goto("/sign-up");
  await label(page, "Email").fill(email);
  await label(page, "Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/check-email?for=sign-up");
  await page.goto((await lastEmail(email)).links[0]);
  await page.getByRole("button", { name: "Confirm and continue" }).click();
  await page.waitForURL("**/setup");
}

/** invoice count for a customer, read from the Sales list */
export async function invoiceRowsFor(page: Page, customer: string) {
  await page.goto("/sales?type=invoice");
  await page.getByRole("table").or(page.getByText(/No sales yet|Nothing here/)).first().waitFor(); // rows stream in after the shell
  return page.getByRole("row").filter({ hasText: customer }).count();
}

/**
 * Next streams some Suspense content as hidden segments (`<div hidden id="S:n">`) that can stay in
 * the DOM after the client has rendered the same form. Users never see them, but getByLabel and
 * getByText still match them. Role queries skip hidden elements; these two helpers do the same.
 */
export const label = (page: Page, name: string | RegExp) => page.getByLabel(name).filter({ visible: true });
/** visible text; toasts are also copied into a screen-reader announcer, so take the first match */
export const seen = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first();

/**
 * The file input on the page you can see. Next keeps the page you came from mounted but hidden
 * (`display: none` on its root, e.g. the new form after Save), so a bare `input[type=file]` can
 * find that page's drop zone too.
 */
export const fileInput = (page: Page) => page.locator('input[type="file"]:not([style*="display: none"] *)');
