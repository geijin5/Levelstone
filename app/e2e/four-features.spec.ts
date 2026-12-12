import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, expectAccessible, expectNoSideScroll } from "./fixtures";

// The statement check, receipt reading, the phone install and the weekly email.
const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const snap = (page: Page) => page.locator('input[type="file"]').setInputFiles({ name: "r.png", mimeType: "image/png", buffer: PNG });

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: option }).first().click();
}

test.describe("as an admin", () => {
  test.use(asDemo);

  test("CHECK-1 a file another account already has is stopped, and one click moves it", async ({ page }) => {
    const tag = uniq();
    const body = ["Date,Description,Amount", ...[1, 2, 3, 4].map((n) => `11/0${n}/2026,TWICE ${tag} ${n},-${n}.00`)].join("\n");
    const choose = async (account: string) => {
      await page.goto("/banking/upload", { waitUntil: "networkidle" });
      await label(page, "Account").filter({ has: page.locator("option") }).selectOption({ label: account });
      await page.locator('input[type="file"]').setInputFiles({ name: `${tag}.csv`, mimeType: "text/csv", buffer: Buffer.from(body) });
      await page.getByRole("button", { name: "Next" }).click();
    };
    const importBtn = page.getByRole("button", { name: "Import 4 lines" });
    await choose("Savings");
    await importBtn.click();
    await expect(page.getByRole("heading", { name: "4 new lines imported" })).toBeVisible();

    await choose("Checking");
    await expect(seen(page, "Savings already has these lines")).toBeVisible();
    await expect(importBtn).toBeDisabled();
    await expectAccessible(page);
    const anyway = page.getByRole("checkbox", { name: /import it into Checking anyway/ });
    await anyway.click();
    await expect(importBtn).toBeEnabled();
    await anyway.click();
    await page.getByRole("button", { name: "Use Savings instead" }).click();
    await expect(seen(page, "Savings already has these lines")).toBeHidden();
    await importBtn.click();
    await expect(page.getByRole("heading", { name: "Nothing new in that file" })).toBeVisible();
  });

  test("READ-1 a photo fills in the form, without touching what was typed", async ({ page }) => {
    await page.route("**/api/receipts/read", async (r) => {
      expect(r.request().headers()["content-type"]).toBe("image/jpeg");
      await r.fulfill({ json: { merchant: "Corner Hardware", totalCents: 4321, date: "2026-12-01", vendor: null, categoryId: null, note: null } });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/expenses/receipt", { waitUntil: "networkidle" });
    await label(page, "Date").fill("2026-12-05");
    await snap(page);
    await expect(seen(page, "Filled in from the receipt")).toBeVisible();
    await expect(label(page, "Total")).toHaveValue("43.21");
    await expect(label(page, "Date")).toHaveValue("2026-12-05");
    await expect(label(page, "Note (optional)")).toHaveValue("Corner Hardware");
    await expectAccessible(page);
    await expectNoSideScroll(page);
  });

  test("READ-2 when reading fails, the form still works by hand", async ({ page }) => {
    await page.route("**/api/receipts/read", (r) => r.fulfill({ status: 404, json: { error: "Receipt reading isn’t switched on." } }));
    await page.goto("/expenses/receipt", { waitUntil: "networkidle" });
    await snap(page);
    await expect(seen(page, "Receipt reading isn’t switched on.")).toBeVisible();
    await expect(page.getByRole("img", { name: "The receipt you took" })).toBeVisible();
    await label(page, "Total").fill("5.00");
    await expect(page.getByRole("button", { name: "Save and view" })).toBeEnabled();
  });

  test("SNAP-2 saving several in a row starts an empty form each time", async ({ page }) => {
    await page.route("**/api/receipts/read", (r) => r.fulfill({ json: { merchant: null, totalCents: null, date: null, vendor: null, categoryId: null, note: null } }));
    await page.goto("/expenses/receipt", { waitUntil: "networkidle" });
    let url = page.url();
    for (const total of ["1.11", "2.22", "3.33"]) {
      await snap(page);
      await expect(page.getByRole("img", { name: "The receipt you took" })).toBeVisible();
      await label(page, "Total").fill(total);
      await pick(page, "What was it for?", "Meals");
      await page.getByRole("button", { name: "Save and snap another" }).click();
      await page.waitForURL((u) => u.href !== url);
      url = page.url();
      await expect(seen(page, "Expense saved, with the receipt attached")).toBeVisible();
      await expect(label(page, "Total")).toHaveValue("");
      await expect(page.getByRole("img", { name: "The receipt you took" })).toBeHidden();
    }
  });

  test("READ-3 the reader refuses other sites and files that aren't receipts", async ({ page, baseURL }) => {
    const post = (origin: string, data: Buffer) => page.request.post("/api/receipts/read", { headers: { origin, "content-type": "image/png" }, data });
    expect((await post("https://evil.example", PNG)).status()).toBe(403);
    expect((await post(baseURL!, Buffer.from("hello"))).status()).toBe(415);
  });

  test("WEEK-1 turn on the weekly summary and send one now", async ({ page }) => {
    await page.goto("/settings/automation", { waitUntil: "networkidle" });
    const card = page.locator("form").filter({ hasText: "Email me a summary every Monday" });
    await card.getByRole("checkbox").click();
    await card.getByRole("button", { name: "Save" }).click();
    await expect(seen(page, "Weekly summary saved")).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(card.getByRole("checkbox")).toBeChecked();
    await card.getByRole("button", { name: "Send last week’s now" }).click();
    await expect(seen(page, /Last week’s summary sent to /)).toBeVisible();
    await expectAccessible(page);
  });

  test("APP-1 Home has Snap a receipt on a phone only, and links the install details", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const b = page.getByRole("link", { name: "Snap a receipt" });
    await expect(b).toBeVisible();
    await expectNoSideScroll(page);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(b).toBeHidden();
  });
});

test("APP-2 the install details and icons load signed out; customers' pages don't link them", async ({ page, request }) => {
  const r = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
  expect(r.status()).toBe(200);
  const m = await r.json();
  expect(m).toMatchObject({ display: "standalone", start_url: "/" });
  for (const src of [...new Set([...m.icons.map((i: { src: string }) => i.src), "/app-icon/180.png"])]) {
    const i = await request.get(src as string, { maxRedirects: 0 });
    expect(i.headers()["content-type"]).toBe("image/png");
    expect((await i.body()).readUInt32BE(16)).toBe(parseInt((src as string).split("/").pop()!, 10));
  }
  expect((await request.get("/app-icon/9999.png", { maxRedirects: 0 })).status()).toBe(404);
  await page.goto("/welcome");
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});
