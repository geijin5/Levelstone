import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, freshEmail, lastEmail, expectAccessible, signUpAndConfirm } from "./fixtures";

// The business's logo (Settings) on its invoice emails and the customer's invoice page, and the
// email's From name. The PDF side is covered in test/logo.test.ts.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-5);
// a real 1 × 1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`) }).first().click();
}

test("LOGO-1 add a logo; it goes on the invoice email and the customer's page; the email is from the business; remove it", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit Logo" }).click();

  // the wrong kind of file is refused before upload
  await label(page, "Image").setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
  await expect(page.getByText("Use a PNG or JPEG image for the logo")).toBeVisible();

  await label(page, "Image").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("img", { name: "The logo you chose" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save logo" }).click();
  await expect(page.getByText("Logo saved").first()).toBeVisible();
  await expect(page.getByRole("img", { name: "Your logo" })).toBeVisible();

  // send an invoice
  const name = `Logo customer ${uniq()}`;
  await page.goto("/sales/customers/new");
  await label(page, /Display name/).fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
  await page.goto("/sales/invoices/new");
  await pick(page, "Customer", name);
  await pick(page, "Line 1 product or service", "Design hours");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
  await page.getByRole("button", { name: "Send" }).click();
  const to = freshEmail("logo");
  const dialog = page.getByRole("dialog", { name: "Email this invoice" });
  await dialog.getByLabel(/^To/).fill(to);
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(`Sent to ${to}`).first()).toBeVisible();

  const m = (await lastEmail(to)) as Awaited<ReturnType<typeof lastEmail>> & { fromName?: string; html: string; attachments: { name: string }[] };
  expect(m.fromName).toMatch(/ via Levelstone$/);
  expect(m.html).toContain(`<img src="cid:logo"`);
  expect(m.attachments.map((a) => a.name)).toContain("logo.png");

  // the customer's page shows it above the business's name
  const link = m.links.find((l) => l.includes("/pay/"))!;
  await page.goto(new URL(link).pathname);
  const logo = page.locator("article header img");
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(1);

  // remove it
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit Logo" }).click();
  await page.getByRole("button", { name: "Remove logo" }).click();
  await expect(page.getByText("Logo removed").first()).toBeVisible();
  await expect(page.getByText(/^None yet\./)).toBeVisible();
  await page.goto(new URL(link).pathname);
  await expect(page.locator("article header img")).toHaveCount(0);
});

test("LOGO-2 the account page adds and removes the logo too", async ({ page }) => {
  await page.goto("/account");
  const card = page.locator("section", { has: page.getByRole("heading", { name: "Business logo" }) });
  await expect(card).toBeVisible();
  await card.getByLabel("Image").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await card.getByRole("button", { name: "Save logo" }).click();
  await expect(seen(page, "Logo saved")).toBeVisible();
  await expect(card.getByRole("img", { name: "Your logo" })).toBeVisible();
  await expectAccessible(page);
  // the same logo is in Settings
  await page.goto("/settings");
  await expect(page.getByRole("img", { name: "Your logo" })).toBeVisible();
  await page.goto("/account");
  await card.getByRole("button", { name: "Remove logo" }).click();
  await expect(seen(page, "Logo removed")).toBeVisible();
  await expect(card.getByRole("img", { name: "Your logo" })).toHaveCount(0);
});

test.describe("setup", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("LOGO-3 a logo chosen during setup is on the new books; a wrong file is refused first", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("logo-setup"));
    await label(page, "Business name").fill(`Logo Setup ${uniq()}`);
    await label(page, "Logo").setInputFiles({ name: "logo.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
    await expect(seen(page, "Use a PNG or JPEG image for the logo")).toBeVisible();
    await label(page, "Logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByRole("img", { name: "The logo you chose" })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL("/");
    await page.goto("/settings");
    await expect(page.getByRole("img", { name: "Your logo" })).toBeVisible();
  });
});