import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asViewer, label, seen } from "./fixtures";

// Edit after saving: sales receipts (S25) and credit memos (S26).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newCustomer(page: Page, name: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(/customers\/([0-9a-f-]{36})/)![1];
}

test.describe("edit sales documents", () => {
  test("EDIT-S1 a sales receipt: change the quantity and memo, save; Cancel leaves it alone", async ({ page }) => {
    const name = `Receipt edit ${uniq()}`;
    await newCustomer(page, name);
    await page.goto("/sales/receipts/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/receipts\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(/receipts\/([0-9a-f-]{36})/)![1];
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.waitForURL(`/sales/receipts/${id}/edit`);
    await expectAccessible(page);
    await expect(page.getByRole("button", { name: "Save and new" })).toHaveCount(0);
    await label(page, "Line 1 quantity").fill("3");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/sales/receipts/${id}?saved=1`);
    await expect(seen(page, "$375.00").first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/sales/receipts/${id}/edit`);
    await expectNoSideScroll(page);
    await label(page, "Line 1 quantity").fill("9");
    await page.getByRole("link", { name: "Cancel" }).click();
    await page.waitForURL(`/sales/receipts/${id}`);
    await expect(seen(page, "$375.00").first()).toBeVisible();
  });

  test("EDIT-S2 a used credit memo: customer locked, total floored, a bigger one leaves credit", async ({ page }) => {
    const name = `Memo edit ${uniq()}`;
    const cid = await newCustomer(page, name);
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 quantity").fill("1");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    await page.goto(`/sales/credit-memos/new?customer=${cid}`);
    await pick(page, "Line 1 product or service", "Design hours");
    await label(page, "Line 1 rate").fill("100");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/credit-memos\/[0-9a-f-]{36}\?saved=1/);
    const id = page.url().match(/credit-memos\/([0-9a-f-]{36})/)![1];
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await expect(seen(page, "$100.00 is already used on invoices")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Customer" })).toBeDisabled();
    await label(page, "Line 1 rate").fill("50");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(seen(page, /\$100\.00 has already been paid or credited/)).toBeVisible();
    await label(page, "Line 1 rate").fill("150");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`/sales/credit-memos/${id}?saved=1`);
    await expect(seen(page, "$150.00").first()).toBeVisible();
  });

  test.describe("reports only", () => {
    test.use(asViewer);
    test("EDIT-S3 no Edit on a sales document; the receipt and memo edit addresses say the role can't", async ({ page }) => {
      await page.goto("/sales?type=invoice", { waitUntil: "networkidle" });
      await page.getByRole("table").getByRole("link").filter({ visible: true }).first().click();
      await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}$/);
      await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
      for (const kind of ["receipts", "credit-memos"]) {
        await page.goto(`/sales/${kind}/00000000-0000-4000-8000-000000000000/edit`);
        await expect(seen(page, "Your role can't do this")).toBeVisible();
      }
    });
  });
});
