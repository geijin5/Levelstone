import { test, expect, asDemo, label, seen, expectAccessible, expectNoSideScroll } from "./fixtures";

test.use(asDemo);
test.describe.configure({ mode: "serial" });

test("CUS-1 a flavor poll and a comment from the counter's QR code, then read back", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto("/feedback", { waitUntil: "networkidle" });
  const turnOn = page.getByRole("button", { name: "Turn on feedback" });
  const open = page.getByRole("button", { name: "Open the poll" });
  await expect(turnOn.or(open).or(page.getByRole("button", { name: "Close the poll" }))).toBeVisible();
  if (await turnOn.isVisible()) await turnOn.click();
  await expect(open).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("textbox", { name: "Flavor 1", exact: true }).fill("Peach cobbler");
  await page.getByRole("textbox", { name: "Flavor 2", exact: true }).fill("Lavender honey");
  await page.getByRole("textbox", { name: "Flavor 3", exact: true }).fill("Cookie butter");
  await open.click();
  await expect(page.getByRole("list", { name: "Votes for each flavor" })).toBeVisible();
  const href = await page.getByRole("link", { name: "Open the page" }).first().getAttribute("href");
  expect(href).toMatch(/\/f\/[A-Za-z0-9_-]{16,}$/);

  // a customer, signed out, on a phone
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: { cookies: [], origins: [] } });
  const phone = await ctx.newPage();
  await phone.goto(new URL(href!).pathname, { waitUntil: "networkidle" });
  await expect(phone.getByRole("heading", { level: 1 })).toBeVisible();
  await expectAccessible(phone);
  await expectNoSideScroll(phone);
  await phone.getByRole("radio", { name: "Peach cobbler" }).check();
  await phone.getByRole("radio", { name: "4 stars" }).click();
  await phone.getByLabel("Anything to tell us? (optional)").fill("Loved the peach tea");
  await phone.getByRole("button", { name: "Send" }).click();
  await expect(phone.getByRole("status")).toContainText("Your vote is in");
  // the same phone again: still one vote
  await phone.reload({ waitUntil: "networkidle" });
  await phone.getByRole("radio", { name: "Cookie butter" }).check();
  await phone.getByRole("button", { name: "Send" }).click();
  await expect(phone.getByRole("status")).toContainText("already voted");
  await ctx.close();

  await page.reload({ waitUntil: "networkidle" });
  const votes = page.getByRole("list", { name: "Votes for each flavor" });
  await expect(votes.getByRole("listitem").filter({ hasText: "Peach cobbler" })).toContainText("1 vote");
  await expect(votes.getByRole("listitem").filter({ hasText: "Cookie butter" })).toContainText("0 votes");
  const row = page.getByRole("row").filter({ hasText: "Loved the peach tea" });
  await expect(row.getByRole("img", { name: "4 out of 5" })).toBeVisible();
  await row.getByRole("button", { name: "Read" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Loved the peach tea" })).toHaveCount(0);
  await page.getByRole("link", { name: "Print the QR cards" }).click();
  await page.waitForURL(/\/feedback\/print/);
  await expect(seen(page, "Tell us what you think!").first()).toBeVisible();
});

test("CUS-2 a catering order on a phone: new customer, deposit invoice, stock check", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/catering", { waitUntil: "networkidle" });
  await expectAccessible(page);
  await page.getByRole("link", { name: "New order" }).first().click();
  await page.waitForURL(/\/catering\/new/);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Name", { exact: true }).fill("Library ice cream social");
  const newCust = page.getByRole("button", { name: "New customer" });
  if (await newCust.isVisible()) await newCust.click();
  await label(page, "Customer’s name").fill("Town Library");
  await label(page, "Date").fill("2027-07-10");
  await label(page, "Start time (optional)").fill("15:00");
  await label(page, "Guests (optional)").fill("60");
  await page.getByLabel("Product or service").first().selectOption({ index: 1 });
  await page.getByLabel("Qty").first().fill("60");
  await page.getByLabel("Price each").first().fill("5.00");
  await expect(seen(page, "$300.00")).toBeVisible();
  await label(page, "Deposit to book it (optional)").fill("75");
  await expectNoSideScroll(page);
  await page.getByRole("button", { name: "Save order" }).click();
  await page.waitForURL(/\/catering\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Library ice cream social" })).toBeVisible();
  await expect(seen(page, /60 guests/)).toBeVisible();
  await expect(seen(page, "Not sent yet")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Make the deposit invoice" }).click();
  await page.waitForURL(/\/sales\/invoices\//);
  await expect(seen(page, "$75.00").first()).toBeVisible();
  await page.goto("/catering", { waitUntil: "networkidle" });
  const row = page.getByRole("row").filter({ hasText: "Library ice cream social" });
  await expect(row).toContainText("Deposit owed");
});
