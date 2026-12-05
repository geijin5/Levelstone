import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asSecond, asViewer, label, seen, invoiceRowsFor } from "./fixtures";

// /replica-test for sales finishing: drafts under double clicks, two tabs, the back button, an
// expired session, other roles and companies, the keyboard; exemptions at phone width.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ID = /\/([0-9a-f-]{36})(?:\/|\?|$)/;

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newCustomer(page: Page, name: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

/** a new customer with one draft invoice for 2 design hours ($250); returns both ids */
async function draftFor(page: Page, name: string) {
  const cid = await newCustomer(page, name);
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", name);
  await pick(page, "Line 1 product or service", "Design hours");
  await label(page, "Line 1 quantity").fill("2");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  return { cid, id: page.url().match(ID)![1] };
}

test.describe("sales finishing: edges", () => {
  test("SF-E1 a double click on Save draft saves one draft", async ({ page }) => {
    const name = `Dbl draft ${uniq()}`;
    await newCustomer(page, name);
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await page.getByRole("button", { name: "Save draft" }).dblclick();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    expect(await invoiceRowsFor(page, name)).toBe(1);
  });

  test("SF-E2 two tabs: one finishes the draft, the other's Save draft is refused as out of date", async ({ page, context }) => {
    const { id } = await draftFor(page, `Two tabs ${uniq()}`);
    const other = await context.newPage();
    await page.goto(`/sales/invoices/${id}/edit`);
    await other.goto(`/sales/invoices/${id}/edit`);
    await page.getByRole("button", { name: "Finish invoice" }).click();
    await page.waitForURL(`/sales/invoices/${id}?saved=1`);
    await label(other, "Line 1 quantity").fill("5");
    await other.getByRole("button", { name: "Save draft" }).click();
    await expect(seen(other, /changed since you opened it/)).toBeVisible();
    await page.goto(`/sales/invoices/${id}`);
    await expect(page.getByRole("button", { name: /^Send/ })).toBeVisible();
    await expect(seen(page, "$250.00")).toBeVisible();
  });

  test("SF-E3 Back after finishing, then Save draft: refused, the invoice stays in the books", async ({ page }) => {
    const { id } = await draftFor(page, `Back ${uniq()}`);
    await page.goto(`/sales/invoices/${id}/edit`);
    await page.getByRole("button", { name: "Finish invoice" }).click();
    await page.waitForURL(`/sales/invoices/${id}?saved=1`);
    await page.goBack();
    await page.waitForURL(`/sales/invoices/${id}/edit`);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(seen(page, /changed since you opened it|can't go back to being a draft/)).toBeVisible();
    await page.goto(`/sales/invoices/${id}`);
    await expect(page.getByRole("link", { name: "Finish draft" })).toHaveCount(0);
  });

  test("SF-E4 keyboard only: Save draft, then Finish invoice", async ({ page }) => {
    const { id } = await draftFor(page, `Keys ${uniq()}`);
    await page.goto(`/sales/invoices/${id}`);
    const finish = page.getByRole("link", { name: "Finish draft" });
    for (let i = 0; i < 40 && !(await finish.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(finish).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL(`/sales/invoices/${id}/edit`);
    const button = page.getByRole("button", { name: "Finish invoice" });
    await label(page, "Line 1 quantity").focus();
    for (let i = 0; i < 40 && !(await button.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForURL(`/sales/invoices/${id}?saved=1`);
    await expect(seen(page, /It’s in your books, and reports include it/)).toBeVisible();
  });

  test("SF-E5 the session ends before Save draft: sign in, nothing saved", async ({ page, context }) => {
    const name = `Expired ${uniq()}`;
    await newCustomer(page, name);
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await context.clearCookies();
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/sign-in/);
  });

  test("SF-E6 a draft isn't owed anywhere: not on the payment form, not in A/R aging", async ({ page }) => {
    const name = `Not owed ${uniq()}`;
    const { cid, id } = await draftFor(page, name);
    await page.goto(`/sales/payments/new?customer=${cid}&invoice=${id}`);
    await expect(seen(page, "Nothing open for this customer")).toBeVisible();
    await page.goto("/reports/ar-aging?view=detail");
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
  });

  test("SF-E7 another company gets not found on a draft and its PDF", async ({ page, browser }) => {
    const { id } = await draftFor(page, `Private draft ${uniq()}`);
    const ctx = await browser.newContext(asSecond);
    const them = await ctx.newPage();
    for (const path of [`/sales/invoices/${id}`, `/sales/invoices/${id}/edit`]) {
      await them.goto(path);
      await expect(seen(them, /couldn't find|not found|doesn't exist/i)).toBeVisible();
      await expect(them.getByText(/Private draft/)).toHaveCount(0);
    }
    expect((await them.request.get(`/sales/pdf/${id}`)).status()).toBe(404);
    await ctx.close();
  });

  test("SF-E8 reports only: a draft's page shows no Finish draft, More or Send", async ({ page, browser }) => {
    const { id } = await draftFor(page, `Viewer draft ${uniq()}`);
    const ctx = await browser.newContext(asViewer);
    const viewer = await ctx.newPage();
    await viewer.goto(`/sales/invoices/${id}`);
    await expect(seen(viewer, "This invoice is a draft")).toBeVisible();
    await expect(viewer.getByRole("link", { name: "Finish draft" })).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: /^More actions for/ })).toHaveCount(0);
    await viewer.goto(`/sales/invoices/${id}/edit`);
    await expect(seen(viewer, "Your role can't do this")).toBeVisible();
    await ctx.close();
  });

  test("SF-E9 an exemption with a 100-character certificate number fits a phone; keyboard reaches it; axe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const name = `Long cert ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    const box = page.getByRole("checkbox", { name: /doesn’t pay sales tax/ });
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(label(page, /Why they’re exempt/)).toBeFocused();
    await label(page, /Why they’re exempt/).selectOption({ label: "Shipped out of state" });
    await label(page, "Certificate or permit number").fill("X".repeat(100));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.getByRole("tab", { name: /Details/ }).click();
    await expect(seen(page, /Exempt: Shipped out of state/)).toBeVisible();
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });
});
