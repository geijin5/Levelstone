import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen } from "./fixtures";

// Sales tax (S41 S42): set up an agency and its rate, turn it on, charge it on an invoice, see what's
// owed and record a payment. The demo books are shared with the other specs, so it's turned off again.
test.use(asDemo);
test.describe.configure({ mode: "serial" });

const tag = Date.now().toString(36).slice(-5).toUpperCase();
const AGENCY = `E2E Revenue ${tag}`;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function turnOff(page: Page) {
  await page.goto("/taxes/setup");
  const box = page.getByRole("checkbox", { name: /Charge sales tax on invoices/ });
  // the page streams in: wait for the box before deciding there's nothing to turn off
  await box.waitFor({ timeout: 15_000 }).catch(() => {});
  if (await box.count() && await box.isChecked()) {
    await box.uncheck();
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(seen(page, "Sales tax is off")).toBeVisible();
  }
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: asDemo.storageState });
  await turnOff(page);
  await page.close();
});

test("TAX-1 set up an agency, turn sales tax on, and an invoice charges it", async ({ page }) => {
  await page.goto("/taxes/setup");
  await expectAccessible(page);
  if (await page.getByRole("button", { name: "Add an agency" }).count()) await page.getByRole("button", { name: "Add an agency" }).click();
  const form = page.getByRole("form", { name: "Add an agency" });
  await form.getByLabel("Agency").fill(AGENCY);
  await form.getByLabel("How often you file").selectOption("monthly");
  await form.getByLabel("Collecting since").fill("2026-01-01");
  await form.getByLabel("Rate name").fill(`State ${tag}`);
  await form.getByLabel("Rate %").fill("8");
  await form.getByRole("button", { name: "Add the agency" }).click();
  await expect(page.getByRole("heading", { name: AGENCY })).toBeVisible();
  await expect(seen(page, `${AGENCY} sales tax payable`)).toBeVisible();

  await page.getByRole("checkbox", { name: /Charge sales tax on invoices/ }).check();
  await label(page, "Usual rate").selectOption({ label: `State ${tag} (8%)` });
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(seen(page, "Sales tax is on")).toBeVisible();
  await expectAccessible(page);

  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", "Oak Street Bakery");
  await pick(page, "Line 1 product or service", "Design hours");
  await label(page, "Line 1 quantity").fill("1");
  await label(page, "Line 1 rate").fill("100");
  await expect(page.getByLabel("Sales tax")).toHaveValue(/.+/);
  await expect(page.getByRole("checkbox", { name: "Line 1 is taxable" })).toBeChecked();
  await expect(seen(page, "$108.00")).toBeVisible();
  // untick the line: no tax
  await page.getByRole("checkbox", { name: "Line 1 is taxable" }).uncheck();
  await expect(seen(page, "$100.00").first()).toBeVisible();
  await page.getByRole("checkbox", { name: "Line 1 is taxable" }).check();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  await expect(seen(page, `Sales tax (State ${tag} 8%)`)).toBeVisible();
  await expect(seen(page, "$108.00")).toBeVisible();
});

test("TAX-2 what's owed shows the tax, and a payment records it", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/taxes");
    await expect(page.getByRole("heading", { name: AGENCY })).toBeVisible();
    await expectNoSideScroll(page);
    await expectAccessible(page);
  }
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: AGENCY }) });
  await expect(card.getByText("$8.00").first()).toBeVisible();
  await card.getByRole("button", { name: "Record a payment" }).click();
  const form = page.getByRole("form", { name: `Pay ${AGENCY}` });
  await form.getByLabel("For the period").selectOption({ label: "Not for one period" });
  await form.getByLabel("Amount paid").fill("8.00");
  await form.getByRole("button", { name: "Record payment" }).click();
  await expect(seen(page, `Payment to ${AGENCY} recorded`)).toBeVisible();
  await expect(card.getByText("1 payment")).toBeVisible();
});

test("TAX-3 turned off, new invoices charge none", async ({ page }) => {
  await turnOff(page);
  await page.goto("/sales/invoices/new");
  await expect(page.getByLabel("Sales tax")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Line 1 is taxable" })).toHaveCount(0);
});
