import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, freshEmail, lastEmail, expectAccessible } from "./fixtures";

// Receive payment emails the customer a receipt when the box is ticked (it is, by default, when
// they have an email); the payment's page can send it again. Card-payment receipts: test/receipts.test.ts.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-5);

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`) }).first().click();
}

async function customerWithInvoice(page: Page, name: string, email?: string) {
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  if (email) await label(page, /^Email/).fill(email);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", name);
  await pick(page, "Line 1 product or service", "Design hours");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
}

test("RCPT-1 a payment received emails the customer a receipt; it can be sent again", async ({ page }) => {
  const email = freshEmail("receipt");
  await customerWithInvoice(page, `Receipt customer ${uniq()}`, email);
  await page.getByRole("link", { name: "Receive payment" }).click();
  await page.waitForURL(/\/sales\/payments\/new\?/);
  const box = page.getByRole("checkbox", { name: "Email the customer a receipt" });
  await expect(box).toBeChecked();
  await expect(seen(page, new RegExp(`or else ${email.replace(/[.+]/g, "\\$&")}`))).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1&receipt=sent/);
  await expect(seen(page, "The customer was emailed a receipt.")).toBeVisible();
  await expect(seen(page, new RegExp(`Receipt emailed .* to ${email.replace(/[.+]/g, "\\$&")}`))).toBeVisible();

  const m = (await lastEmail(email)) as Awaited<ReturnType<typeof lastEmail>> & { fromName?: string };
  expect(m.subject).toMatch(/^Receipt for your payment to /);
  expect(m.fromName).toMatch(/ via Levelstone$/);
  expect(m.text).toMatch(/paid in full/);

  await page.getByRole("button", { name: "Email receipt again" }).click();
  await expect(seen(page, `Receipt sent to ${email}`)).toBeVisible();
});

test("RCPT-2 unticked, or no email on file: no receipt", async ({ page }) => {
  const email = freshEmail("noreceipt");
  await customerWithInvoice(page, `Quiet customer ${uniq()}`, email);
  await page.getByRole("link", { name: "Receive payment" }).click();
  await page.waitForURL(/\/sales\/payments\/new\?/);
  await page.getByRole("checkbox", { name: "Email the customer a receipt" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1$/);
  await expect(seen(page, "Nothing was sent to anyone.")).toBeVisible();
  await expect(lastEmail(email)).rejects.toThrow(/no email/);

  await customerWithInvoice(page, `No mail customer ${uniq()}`);
  await page.getByRole("link", { name: "Receive payment" }).click();
  await page.waitForURL(/\/sales\/payments\/new\?/);
  await expect(page.getByRole("checkbox", { name: "Email the customer a receipt" })).not.toBeChecked();
  await expect(seen(page, /has no email address on file/)).toBeVisible();
});
