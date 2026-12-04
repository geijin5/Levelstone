import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, asStaff, label, seen } from "./fixtures";

// M6 edge and negative cases for reconcile (F10) and reports (F11). Each reconcile case uses a bank
// account of its own, so the shared seed stays unreconciled for the other specs.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
const daysAgo = (n: number) => mdy(new Date(Date.now() - n * 86400000));
const account = (page: Page) => page.getByLabel("Account", { exact: true });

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

async function start(page: Page, name: string, ending: string, date = daysAgo(1)) {
  await page.goto("/reconcile", { waitUntil: "networkidle" });
  await account(page).selectOption({ label: name });
  await label(page, "Statement ending date").fill(date);
  await label(page, "Ending balance").fill(ending);
  await page.getByRole("button", { name: "Start reconciling" }).click();
}

/** a new account whose opening balance is reconciled; returns the report URL */
async function reconciled(page: Page, name: string, opening = "300.00") {
  await bankAccount(page, name, opening);
  await start(page, name, opening);
  await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
  await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
  await expect(seen(page, "Balanced: ready to finish")).toBeVisible();
  await page.getByRole("button", { name: "Finish now" }).click();
  await page.waitForURL(/\/report\?finished=1$/);
  return page.url();
}

test.describe("F10 reconcile edges", () => {
  test("F10-E1 a statement date on or before the last one finished is refused", async ({ page }) => {
    const name = `Date ${uniq()}`;
    await reconciled(page, name);
    await start(page, name, "300.00", daysAgo(5));
    await expect(seen(page, /already reconciled through/)).toBeVisible();
    await expect(page).toHaveURL(/\/reconcile$/);
  });

  test("F10-E2 a reconciled line can't be voided; undo, and it can", async ({ page }) => {
    const name = `Lock ${uniq()}`;
    await reconciled(page, name);
    await page.getByRole("region", { name: "Reconciled" }).getByRole("link", { name: "Journal entry" }).click();
    await page.getByRole("button", { name: /^More actions/ }).click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Void it" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("This transaction is reconciled. Undo the reconciliation before changing it.");
    await page.keyboard.press("Escape");
    await page.goto("/reconcile/history", { waitUntil: "networkidle" });
    await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: /^Undo reconciliation/ }).click();
    await page.getByRole("button", { name: "Undo reconciliation", exact: true }).click();
    await expect(seen(page, "Reconciliation undone")).toBeVisible();
    // the history row now says Undone, and the report says so too
    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toContainText("Undone");
    await row.getByRole("link").first().click();
    await expect(seen(page, "This reconciliation was undone")).toBeVisible();
  });

  test("F10-E3 two tabs: finished in one, a tick in the other is refused, not lost silently", async ({ page, context }) => {
    const name = `Tabs ${uniq()}`;
    await bankAccount(page, name, "40.00");
    await start(page, name, "40.00");
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    const other = await context.newPage();
    await other.goto(page.url(), { waitUntil: "networkidle" });
    await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
    await expect(seen(page, "Balanced: ready to finish")).toBeVisible();
    await page.getByRole("button", { name: "Finish now" }).click();
    await page.waitForURL(/\/report\?finished=1$/);
    // the other tab still shows it unticked; ticking there is refused and put back
    await other.getByRole("checkbox", { name: /^Journal entry/ }).click();
    await expect(seen(other, /already finished/)).toBeVisible();
    await expect(other.getByRole("checkbox", { name: /^Journal entry/ })).not.toBeChecked();
    await other.close();
  });

  test("F10-E4 double-clicking Finish finishes once", async ({ page }) => {
    const name = `Dbl ${uniq()}`;
    await bankAccount(page, name, "25.00");
    await start(page, name, "25.00");
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
    await expect(seen(page, "Balanced: ready to finish")).toBeVisible();
    await page.getByRole("button", { name: "Finish now" }).dblclick();
    await page.waitForURL(/\/report\?finished=1$/);
    await page.goto("/reconcile/history", { waitUntil: "networkidle" });
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(1);
  });

  test("F10-E5 back after finishing lands on the report, not an editable workspace", async ({ page }) => {
    const name = `Back ${uniq()}`;
    await reconciled(page, name);
    await page.goBack();
    await page.reload();
    await expect(page).toHaveURL(/\/report$/);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
  });

  test("F10-E6 a 60-character name with emoji fits a phone on S10, S11 and the report", async ({ page }) => {
    const name = `Rainy-day reserve for the Riverside studio move 🏦 ${uniq()}`.slice(0, 60);
    await bankAccount(page, name, "12.34");
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page, name, "12.34");
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    await expectNoSideScroll(page);
    await expectAccessible(page);
    await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
    await page.getByRole("button", { name: "Finish now" }).click();
    await page.waitForURL(/\/report\?finished=1$/);
    await expectNoSideScroll(page);
    await page.goto("/reconcile", { waitUntil: "networkidle" });
    await expectNoSideScroll(page);
  });

  test("F10-E7 keyboard only: tick with Space, finish with Enter", async ({ page }) => {
    const name = `Keys ${uniq()}`;
    await bankAccount(page, name, "9.00");
    await start(page, name, "9.00");
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    const box = page.getByRole("checkbox", { name: /^Journal entry/ });
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).toBeChecked();
    await expect(seen(page, "Balanced: ready to finish")).toBeVisible();
    await page.getByRole("button", { name: "Finish now" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/report\?finished=1$/);
  });

  test("F10-N2 discarded in another tab: a tick says it's gone", async ({ page, context }) => {
    const name = `Gone ${uniq()}`;
    await bankAccount(page, name, "5.00");
    await start(page, name, "5.00");
    await page.waitForURL(/\/reconcile\/[0-9a-f-]{36}$/);
    const other = await context.newPage();
    await other.goto(page.url(), { waitUntil: "networkidle" });
    await other.getByRole("button", { name: "Discard" }).click();
    await other.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
    await other.waitForURL(/discarded=1/);
    await page.getByRole("checkbox", { name: /^Journal entry/ }).check();
    await expect(seen(page, /no longer exists/)).toBeVisible();
    await other.close();
  });
});

test.describe("F10 roles", () => {
  test.describe("reports only", () => {
    test.use(asViewer);
    test("F10-N3 can read reconcile and history, can't start, tick or undo; can export reports", async ({ page }) => {
      await page.goto("/reconcile", { waitUntil: "networkidle" });
      await expect(seen(page, "View only")).toBeVisible();
      await expect(page.getByRole("button", { name: "Start reconciling" })).toHaveCount(0);
      const resume = await page.getByRole("link", { name: /^Resume: statement ending/ }).first().getAttribute("href");
      await page.goto(resume!);
      await expect(page.getByRole("checkbox")).toHaveCount(0);
      await expect(seen(page, "Your role can't do this")).toBeVisible();
      await page.goto("/reconcile/history", { waitUntil: "networkidle" });
      await expect(page.getByRole("button", { name: /^Undo reconciliation/ })).toHaveCount(0);
      await expectAccessible(page);
      expect((await page.request.get("/reports/trial-balance/export")).status()).toBe(200);
    });
  });

  test.describe("standard user", () => {
    test.use(asStaff);
    test("F10-N4 can reconcile but not undo", async ({ page }) => {
      await page.goto("/reconcile", { waitUntil: "networkidle" });
      await expect(page.getByRole("button", { name: "Start reconciling" }).or(seen(page, "A reconciliation is already in progress"))).toBeVisible();
      await page.goto("/reconcile/history", { waitUntil: "networkidle" });
      await expect(page.getByRole("row")).not.toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Undo reconciliation/ })).toHaveCount(0);
    });
  });
});

test.describe("F11 report edges", () => {
  test("F11-E8 drill from the balance sheet opens this fiscal year's lines with the opening balance", async ({ page }) => {
    await page.goto("/reports/balance-sheet");
    await page.getByRole("link", { name: /Checking/ }).first().click();
    await page.waitForURL(/\/reports\/general-ledger\?.*account=/);
    const region = page.getByRole("region", { name: /Checking/ });
    await expect(region.getByRole("row", { name: /Opening balance/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Transaction detail: Checking/, level: 1 })).toBeVisible();
  });

  test("F11-E9 printing hides the app's header, sidebar and the options form", async ({ page }) => {
    await page.goto("/reports/profit-and-loss");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("banner")).toBeHidden();
    await expect(page.getByRole("form", { name: "Report options" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Print or PDF" })).toBeHidden();
    await expect(page.getByRole("row", { name: /^Net income/ })).toBeVisible();
  });

  test("F11-N4 a junk or foreign account in the URL shows all accounts, not an error", async ({ page }) => {
    for (const q of ["account=abc", "account=00000000-0000-0000-0000-000000000000"]) {
      await page.goto(`/reports/general-ledger?${q}`);
      await expect(page.getByRole("heading", { name: "General ledger", level: 1 })).toBeVisible();
      await expect(page.getByRole("region", { name: /Checking/ }).first()).toBeVisible();
    }
  });
});
