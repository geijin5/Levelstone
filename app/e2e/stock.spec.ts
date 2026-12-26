import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, expectAccessible, expectNoSideScroll } from "./fixtures";

const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
let n = 0;
const upc = () => `7${String(Date.now() + n++).slice(-9)}${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;

async function newItem(page: Page, name: string, opts: { code?: string; qty?: string; unit?: string } = {}) {
  await page.goto("/stock/new", { waitUntil: "networkidle" });
  await label(page, "Name").fill(name);
  if (opts.code) {
    await page.getByRole("radio", { name: /It comes with a barcode/ }).check();
    await label(page, "Barcode on the package").fill(opts.code);
  }
  if (opts.unit) await label(page, "Counted in").fill(opts.unit);
  if (opts.qty) await label(page, "On hand now (optional)").fill(opts.qty);
  await page.getByRole("button", { name: "Add item" }).click();
  await page.waitForURL(/\/stock\/[0-9a-f-]{36}\?saved=1/);
}
const scanType = async (page: Page, code: string) => {
  await label(page, /Or type the code/).fill(code);
  await page.getByRole("button", { name: "Find" }).click();
};

test.use(asDemo);

test("STOCK-1 an item labelled here gets a barcode, and its labels print", async ({ page }) => {
  const name = `Vanilla ${uniq()}`;
  await newItem(page, name, { qty: "4", unit: "tub" });
  await expect(seen(page, `${name} added`)).toBeVisible();
  await expect(page.getByText(/^LS\d{6}$/)).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Print labels" }).click();
  await page.waitForURL(/\/stock\/labels\?item=/);
  await expect(page.getByRole("img", { name: new RegExp(`Label for ${name}`) })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print 1 label" })).toBeEnabled();
  await label(page, "Label size").selectOption("40x30");
  await page.getByRole("textbox", { name: `How many labels for ${name}` }).fill("12");
  await expect(page.getByRole("button", { name: "Print 12 labels" })).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Save as images/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  await expectAccessible(page);
});

test("STOCK-2 scanning adds and takes out at once, can be undone, and counts", async ({ page }) => {
  const name = `Red Bull ${uniq()}`, code = upc();
  await newItem(page, name, { code, qty: "10", unit: "can" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stock/scan", { waitUntil: "networkidle" });
  await expectNoSideScroll(page);
  await scanType(page, code);
  await expect(seen(page, new RegExp(`Added 1 can of ${name}\\. 11 on hand`))).toBeVisible();
  await scanType(page, `0${code}`); // read as EAN-13
  await expect(seen(page, /12 on hand/)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.getByRole("radio", { name: "Take out" }).click();
  await scanType(page, code);
  await expect(seen(page, new RegExp(`Took out 1 can of ${name}\\. 10 on hand`))).toBeVisible();
  await page.getByRole("radio", { name: "Count" }).click();
  await scanType(page, code);
  await label(page, /How many can are there/).fill("7");
  await page.getByRole("button", { name: "Save count" }).click();
  await expect(seen(page, `${name}: counted 7 can`)).toBeVisible();
  await expectAccessible(page);
});

test("STOCK-3 an unknown barcode becomes a new item, or a case of one you have", async ({ page }) => {
  const name = `Cones ${uniq()}`, box = upc(), kase = upc();
  await newItem(page, name, { code: box, qty: "2", unit: "box" });
  await page.goto("/stock/scan", { waitUntil: "networkidle" });
  await scanType(page, kase);
  await expect(seen(page, "That barcode isn’t on anything yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "New item with this barcode" })).toHaveAttribute("href", `/stock/new?code=${kase}`);
  await page.getByRole("combobox", { name: "Item" }).click();
  await page.keyboard.type(name);
  await page.getByRole("option", { name }).first().click();
  await label(page, "One scan counts as").fill("12");
  await label(page, "Called (optional)").fill("Case of 12");
  await page.getByRole("button", { name: "Add the barcode to it" }).click();
  await expect(seen(page, new RegExp(`Added 12 box of ${name}\\. 14 on hand`))).toBeVisible();
});

test("STOCK-4 the item page changes the count and shows the history; the list says what's low", async ({ page }) => {
  const name = `Syrup ${uniq()}`;
  await newItem(page, name, { code: upc(), qty: "3", unit: "bottle" });
  await page.getByRole("link", { name: "Edit" }).click();
  await label(page, "Running low at (optional)").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/stock\/[0-9a-f-]{36}$/);
  await label(page, "What happened").selectOption("waste");
  await label(page, "How many bottle").fill("1");
  await label(page, "Note (optional)").fill("dropped");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(seen(page, /Saved\. 2 bottle on hand/)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "dropped" })).toContainText("Thrown out");
  await expect(seen(page, /Running low/)).toBeVisible();
  await page.goto("/stock");
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText("Low");
  await expectAccessible(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: /running low/ }).first()).toBeVisible();
});

test("STOCK-5 the camera is allowed after moving through the app from Home, and Square linking explains itself", async ({ page }) => {
  // a phone keeps the rule of the page it first opened, and the app moves between pages without reloading
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Stock", exact: true }).first().click();
  await page.waitForURL(/\/stock$/);
  await page.getByRole("link", { name: "Scan" }).first().click();
  await page.waitForURL(/\/stock\/scan$/);
  expect(await page.evaluate(() => (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy?.allowsFeature("camera"))).toBe(true);
  expect(await page.evaluate(() => (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy?.allowsFeature("microphone"))).toBe(false);
  await page.goto("/stock/square");
  await expect(page.getByRole("heading", { name: "Square sales and stock", level: 1 })).toBeVisible();
  await expectAccessible(page);
});
