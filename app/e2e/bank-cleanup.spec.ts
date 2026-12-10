import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen } from "./fixtures";

// Banking → Clean up: the same charge from two files, another account's statement uploaded into
// Checking, and a transfer that only pairs up once it's moved.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const NL = String.fromCharCode(10);
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
const daysAgo = (n: number) => mdy(new Date(Date.now() - n * 86400000));

async function upload(page: Page, account: string, name: string, text: string) {
  await page.goto("/banking/upload", { waitUntil: "networkidle" });
  await label(page, "Account").filter({ has: page.locator("option") }).selectOption({ label: account });
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: /^Import \d+ lines?$/ }).click();
  await expect(page.getByRole("heading", { name: /imported|Nothing new/ })).toBeVisible();
  return (await page.getByRole("link", { name: "Review transactions" }).getAttribute("href"))!;
}

/** leave only the given rows chosen: other specs' lines share the demo company */
async function only(page: Page, list: string, rows: RegExp[]) {
  const ul = page.getByRole("list", { name: list });
  for (const all of await ul.getByRole("checkbox", { name: /^Select all/ }).all()) {
    await all.check();
    await all.uncheck();
  }
  for (const r of rows) await ul.getByRole("checkbox", { name: r }).check();
}

test("CLEAN-1 a duplicate is flagged on import and removed; a misplaced statement moves; its transfer pairs up", async ({ page }) => {
  const tag = uniq();
  const cents = 10000 + Math.floor(Math.random() * 80000);
  const amt = (cents / 100).toFixed(2);
  const review = await upload(page, "Checking", `checking ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(5)},ADOBE *CREATIVE CLD ${tag},-54.99`, `${daysAgo(4)},TRANSFER OUT ${tag},-${amt}`].join(NL));
  await upload(page, "Checking", `savings ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(4)},ADOBE CREATIVE CLOUD ${tag},-54.99`, `${daysAgo(4)},TRANSFER IN ${tag},${amt}`, `${daysAgo(3)},LUNCH ${tag},-9.00`].join(NL));

  // flagged in review, and not filed by anything automatic
  await page.goto(review, { waitUntil: "networkidle" });
  await expect(seen(page, new RegExp(`Possible duplicate of ADOBE \\*CREATIVE CLD ${tag}`))).toBeVisible();

  await page.getByRole("link", { name: "Clean up" }).click();
  await expect(page.getByRole("heading", { name: "Clean up bank lines" })).toBeVisible();
  await page.getByRole("link", { name: "Checking", exact: true }).click();
  await expect(page.getByRole("link", { name: "Checking", exact: true })).toHaveAttribute("aria-current", "page");
  await expectAccessible(page);
  await expectNoSideScroll(page);

  // 1. the copy from the second file is removed, the first kept
  await only(page, "Possible duplicates", [new RegExp(`^Remove ADOBE CREATIVE CLOUD ${tag}`)]);
  await page.getByRole("button", { name: "Remove 1 line…" }).click();
  await page.getByRole("button", { name: "Remove them" }).click();
  await expect(seen(page, "1 line removed")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: new RegExp(`^Remove ADOBE CREATIVE CLOUD ${tag}`) })).toHaveCount(0);

  // 2. the second file was really Savings' statement
  await page.getByRole("radio", { name: new RegExp(`savings ${tag}\\.csv`) }).check();
  await label(page, "Move its lines to").selectOption({ label: "Savings" });
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(seen(page, /Move 2 lines from Checking to Savings\?/)).toBeVisible();
  await page.getByRole("button", { name: "Move them" }).click();
  await expect(seen(page, "2 lines moved to Savings")).toBeVisible();

  // 3. now both sides of the transfer exist: one transfer, not two separate things
  await only(page, "Transfer pairs", [new RegExp(`^Transfer: TRANSFER OUT ${tag} and TRANSFER IN ${tag}`)]);
  await page.getByRole("button", { name: "Record 1 transfer…" }).click();
  await page.getByRole("button", { name: "Record them" }).click();
  await expect(seen(page, "1 transfer recorded")).toBeVisible();

  await page.goto(`${review}&tab=categorized`, { waitUntil: "networkidle" });
  const out = page.getByRole("listitem").filter({ hasText: `TRANSFER OUT ${tag}` }).filter({ visible: true });
  await expect(out).toContainText("Added as Transfer");
  await page.goto(`${review}&tab=excluded`, { waitUntil: "networkidle" });
  await expect(seen(page, `ADOBE CREATIVE CLOUD ${tag}`)).toBeVisible();
});
