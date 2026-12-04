import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asSecond, label, seen } from "./fixtures";

// M6 reconcile (S10 S11 S12, F10). Each test reconciles a bank account of its own, so the shared
// seed's lines stay unreconciled for the other specs.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
const daysAgo = (n: number) => mdy(new Date(Date.now() - n * 86400000));

/** a new bank account with an opening balance, dated ten days ago */
async function bankAccount(page: Page, name: string, opening: string) {
  await page.goto("/accounting/accounts/new");
  await label(page, "Account type").selectOption({ label: "Bank" });
  await label(page, "Detail type").selectOption("Savings");
  await label(page, "Name").fill(name);
  await label(page, /^Balance$/).fill(opening);
  await label(page, "As of").fill(daysAgo(10));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/accounting\/accounts\?saved=/);
}

async function start(page: Page, name: string, ending: string) {
  await page.goto("/reconcile", { waitUntil: "networkidle" });
  await page.getByLabel("Account", { exact: true }).selectOption({ label: name });
  await expect(page.getByText("(never reconciled)").filter({ visible: true })).toBeVisible();
  await label(page, "Statement ending date").fill(daysAgo(1));
  await label(page, "Ending balance").fill(ending);
  await page.getByRole("button", { name: "Start reconciling" }).click();
  await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: `Reconcile ${name}` })).toBeVisible();
}

test.describe("reconcile (F10)", () => {
  test("M6-R1 start, tick to zero, finish, report, history and undo", async ({ page }) => {
    const name = `Rec ${uniq()}`;
    await bankAccount(page, name, "1,250.00");
    await start(page, name, "1,250.00");
    await expectAccessible(page);
    await expect(seen(page, "Tick items until this is zero")).toBeVisible();
    await page.getByRole("checkbox", { name: /^Journal entry, .*in \$1,250\.00$/ }).check();
    await expect(seen(page, "Balanced: ready to finish")).toBeVisible();
    // the tick is saved straight away: reload, still ticked
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeAttached();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: /^Journal entry/ })).toBeChecked();
    await page.getByRole("button", { name: "Finish now" }).click();
    await page.waitForURL(/\/report\?finished=1$/);
    await expect(seen(page, "Your books agree with the statement.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Reconciled" })).toContainText("$1,250.00");
    await expectAccessible(page);

    await page.goto("/reconcile/history", { waitUntil: "networkidle" });
    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: /^Undo reconciliation/ }).click();
    await page.getByRole("button", { name: "Undo reconciliation", exact: true }).click();
    await expect(seen(page, "Reconciliation undone")).toBeVisible();
    await expect(row).toContainText("Undone");
  });

  test("M6-R2 a difference left: finish with an adjustment against Reconciliation differences", async ({ page }) => {
    const name = `Adj ${uniq()}`;
    await bankAccount(page, name, "500.00");
    await start(page, name, "490.00");
    await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
    await expect(page.getByText("Difference -$10.00").or(page.getByText("Difference ($10.00)")).filter({ visible: true })).toBeVisible();
    await page.getByRole("button", { name: "Finish now" }).click();
    const dlg = page.getByRole("dialog", { name: "The difference isn’t zero" });
    await expect(dlg).toContainText("$10.00");
    await expectAccessible(page);
    await dlg.getByRole("button", { name: "Add adjustment and finish" }).click();
    await page.waitForURL(/\/report\?finished=1$/);
    await expect(seen(page, /An adjustment of 10\.00 was added/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Reconciled" }).getByRole("row")).toHaveCount(4); // head, two lines, total
  });

  test("M6-R3 save for later, resume from S10, edit statement info, then discard", async ({ page }) => {
    const name = `Later ${uniq()}`;
    await bankAccount(page, name, "80.00");
    await start(page, name, "70.00");
    const url = page.url();
    await page.getByRole("link", { name: "Save for later" }).click();
    await page.waitForURL("/reconcile");
    await page.getByLabel("Account", { exact: true }).selectOption({ label: name });
    await expect(seen(page, "A reconciliation is already in progress")).toBeVisible();
    await page.getByRole("link", { name: "Resume", exact: true }).click();
    await page.waitForURL(url);
    await page.getByRole("button", { name: "Edit statement info" }).click();
    const dlg = page.getByRole("dialog", { name: "Statement info" });
    await dlg.getByLabel("Ending balance").fill("80.00");
    await dlg.getByRole("button", { name: "Save" }).click();
    await expect(dlg).toBeHidden();
    await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
    await expect(seen(page, "Balanced: ready to finish")).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
    await page.waitForURL("/reconcile?discarded=1");
    await expect(seen(page, "Reconciliation discarded")).toBeVisible();
  });

  test("M6-N1 a missing date or balance is refused with field errors", async ({ page }) => {
    await page.goto("/reconcile", { waitUntil: "networkidle" });
    await page.getByLabel("Account", { exact: true }).selectOption({ label: "Savings" });
    await label(page, "Statement ending date").fill("");
    await page.getByRole("button", { name: "Start reconciling" }).click();
    await expect(seen(page, "Enter the statement's ending date")).toBeVisible();
    await label(page, "Statement ending date").fill(daysAgo(1));
    await page.getByRole("button", { name: "Start reconciling" }).click();
    await expect(seen(page, "Enter the ending balance from your statement")).toBeVisible();
  });

  test("M6-N2 another company can't see or open a reconciliation", async ({ page, browser }) => {
    const name = `Iso ${uniq()}`;
    await bankAccount(page, name, "10.00");
    await start(page, name, "10.00");
    const url = new URL(page.url()).pathname;
    const ctx = await browser.newContext(asSecond);
    const other = await ctx.newPage();
    await other.goto(url);
    await expect(other.getByRole("heading", { name: "This page could not be found" })).toBeVisible();
    await other.goto("/reconcile/history");
    await expect(other.getByText(name)).toHaveCount(0);
    await ctx.close();
  });
});

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("M6-M1 S10, S11 and S12 fit a phone and pass axe", async ({ page }) => {
    for (const path of ["/reconcile", "/reconcile/history"]) {
      await page.goto(path, { waitUntil: "networkidle" });
      await expectNoSideScroll(page);
      await expectAccessible(page);
    }
    await page.goto("/reconcile", { waitUntil: "networkidle" });
    const resume = page.getByRole("link", { name: /^Resume: statement ending/ }).first();
    await resume.click();
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    await expectNoSideScroll(page);
    await expectAccessible(page);
    await page.goto("/reconcile/history", { waitUntil: "networkidle" });
    await page.getByRole("table").getByRole("link").first().click();
    await page.waitForURL(/\/report$/);
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });
});
