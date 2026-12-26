import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, expectAccessible, expectNoSideScroll } from "./fixtures";

// Runs last (by name): it gives the demo company two shops, which other specs don't expect.
const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
let n = 0;
const upc = () => `8${String(Date.now() + n++).slice(-9)}${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;

async function addShop(page: Page, name: string) {
  await page.goto("/settings/locations", { waitUntil: "networkidle" });
  if (await page.getByText(name, { exact: true }).count()) return;
  await label(page, "New location").fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
}
async function newItem(page: Page, f: { name: string; code: string; unit: string; qty?: string; low?: string; upTo?: string; from?: string; cost?: string }) {
  await page.goto("/stock/new", { waitUntil: "networkidle" });
  await label(page, "Name").fill(f.name);
  await page.getByRole("radio", { name: /It comes with a barcode/ }).check();
  await label(page, "Barcode on the package").fill(f.code);
  await label(page, "Counted in").fill(f.unit);
  if (f.low) await label(page, "Running low at (optional)").fill(f.low);
  if (f.upTo) await label(page, "Buy enough to have (optional)").fill(f.upTo);
  if (f.from) await label(page, "Where you buy it (optional)").fill(f.from);
  if (f.cost) await label(page, new RegExp(`Cost per ${f.unit}`)).fill(f.cost);
  if (f.qty) await label(page, "On hand now (optional)").fill(f.qty);
  if (f.qty && await page.getByLabel("At", { exact: true }).count()) await page.getByLabel("At", { exact: true }).selectOption({ label: "Walnut St" });
  await page.getByRole("button", { name: "Add item" }).click();
  await page.waitForURL(/\/stock\/[0-9a-f-]{36}\?saved=1/);
}

test.use(asDemo);
test.describe.configure({ mode: "serial" });

test("STOCK-6 moving stock between shops by scanning and on the item page", async ({ page }) => {
  await addShop(page, "Walnut St");
  await addShop(page, "Park Ave");
  const name = `Cone box ${uniq()}`, code = upc();
  await newItem(page, { name, code, unit: "box", qty: "10" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stock/scan", { waitUntil: "networkidle" });
  await page.getByLabel("At", { exact: true }).selectOption({ label: "Walnut St" });
  await page.getByRole("radio", { name: "Move" }).click();
  await page.getByLabel("To", { exact: true }).selectOption({ label: "Park Ave" });
  await expectNoSideScroll(page);
  await label(page, /Or type the code/).fill(code);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(seen(page, new RegExp(`Moved 1 box of ${name} from Walnut St to Park Ave\\. Walnut St has 9, Park Ave has 1`))).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByText(/Moved 1 box/).first()).toHaveClass(/line-through/);
  await expectAccessible(page);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/stock", { waitUntil: "networkidle" });
  await page.getByRole("link", { name, exact: true }).click();
  await label(page, "What happened").selectOption("moved");
  await label(page, "How many box").fill("3");
  await page.getByLabel("From", { exact: true }).selectOption({ label: "Walnut St" });
  await page.getByLabel("To", { exact: true }).selectOption({ label: "Park Ave" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(seen(page, "Moved. Walnut St has 7, Park Ave has 3")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Moved to Park Ave" })).toContainText("-3");
  await expect(page.getByRole("row").filter({ hasText: "Moved from Walnut St" })).toContainText("+3");
});

test("STOCK-7 the shopping list groups what's low by store, shares, and adds what was bought", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const syrup = `RB syrup ${uniq()}`, cups = `Cups ${uniq()}`;
  await newItem(page, { name: syrup, code: upc(), unit: "bottle", qty: "1", low: "2", upTo: "6", from: "Webstaurant", cost: "18" });
  await newItem(page, { name: cups, code: upc(), unit: "sleeve", qty: "2", low: "3", from: "Sam's Club" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stock", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Shopping list", exact: true }).click();
  await page.waitForURL(/\/stock\/shopping/);
  await page.getByRole("link", { name: "Walnut St" }).click();
  await expect(page.getByRole("heading", { name: "Webstaurant" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sam's Club" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: `How many ${syrup} to buy` })).toHaveValue("5");
  await expectNoSideScroll(page);
  await expectAccessible(page);
  await page.evaluate(() => { (navigator as { share?: unknown }).share = undefined; });
  await page.getByRole("button", { name: "Share list" }).click();
  await expect(seen(page, /List copied/)).toBeVisible();
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n")).toContain(`Webstaurant\n- ${syrup}: 5 bottle`);
  await page.getByRole("checkbox", { name: `Got ${syrup}` }).click();
  await page.getByRole("textbox", { name: `How many ${cups} to buy` }).fill("4");
  await page.getByRole("checkbox", { name: `Got ${cups}` }).click();
  await label(page, "Put it at").selectOption({ label: "Walnut St" });
  await page.getByRole("button", { name: "Add 2 ticked to stock" }).click();
  await expect(seen(page, "Added 2 items to stock at Walnut St")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: `Got ${syrup}` })).toHaveCount(0);
});

test("STOCK-8 costs typed on the profit page, and the reports open without Square", async ({ page }) => {
  await page.goto("/stock/profit", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Profit per item", level: 1 })).toBeVisible();
  const box = page.getByRole("textbox", { name: /^Cost of one Cups/ }).first();
  await box.fill("2.50");
  await box.press("Enter");
  await expect(seen(page, /: \$2\.50 each/)).toBeVisible();
  await expectAccessible(page);
  await page.goto("/reports");
  await page.getByRole("link", { name: /Best sellers/ }).click();
  await expect(page.getByRole("heading", { name: "Best sellers", level: 1 })).toBeVisible();
  await expect(seen(page, "Connect Square to see what sells")).toBeVisible();
  await expectAccessible(page);
  await page.goto("/reports");
  await page.getByRole("link", { name: /This year against last/ }).click();
  await expect(page.getByRole("heading", { name: "Month by month" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "January" })).toBeVisible();
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSideScroll(page);
});

test("STOCK-9 the website menu marks a flavor sold out on the shop's own website", async ({ page, context }) => {
  test.setTimeout(120_000);
  await addShop(page, "Walnut St");
  await addShop(page, "Park Ave");
  const flavor = `Strawberry ${uniq()}`;
  await page.goto("/stock/new", { waitUntil: "networkidle" });
  await label(page, "Name").fill(flavor);
  await label(page, "Counted in").fill("tub");
  await label(page, "On hand now (optional)").fill("1");
  await page.getByLabel("At", { exact: true }).selectOption({ label: "Walnut St" });
  await page.getByRole("button", { name: "Add item" }).click();
  await page.waitForURL(/\/stock\/[0-9a-f-]{36}\?saved=1/);
  const itemUrl = page.url().replace("?saved=1", "");

  await page.goto("/stock", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Website menu" }).click();
  await page.getByRole("button", { name: "Turn on the website menu" }).click();
  await page.getByLabel("Which shop’s stock").selectOption({ label: "All shops together" });
  await page.getByRole("checkbox", { name: `Show ${flavor} on the website` }).click();
  await page.getByRole("combobox", { name: `Section for ${flavor}` }).fill("Ice cream");
  await page.getByRole("combobox", { name: `Section for ${flavor}` }).blur();
  await expect(page.getByRole("row").filter({ hasText: flavor })).toContainText("Available");
  await expectAccessible(page);
  const script = (await page.locator("pre code").first().textContent())!.split("\n").find((l) => l.startsWith("<script"))!;
  expect(script).toMatch(/^<script src="http:\/\/localhost:\d+\/menu\/[A-Za-z0-9_-]{32}\/widget\.js" defer><\/script>$/);

  // the shop's own website, somewhere else entirely
  const site = `<!doctype html><html><head><title>Miller's Workz menu</title></head><body>
    <ul><li data-levelstone-item="${flavor}">${flavor}</li><li>Vanilla</li></ul>
    <div id="list" data-levelstone-menu></div>${script}</body></html>`;
  // a different site: another port is another origin. (A made-up public name, or 127.0.0.1, trips the
  // browser's guard on pages calling this machine's own address, which the real, public Levelstone doesn't.)
  const port = String(Number(new URL(page.url()).port) + 1);
  await context.route(`http://localhost:${port}/shop-site/**`, (r) => r.fulfill({ contentType: "text/html", body: site }));
  // the shop page's calls to Levelstone go through here, with Levelstone's own headers, so the browser
  // still applies its cross-site (CORS) rules to them, without its guard on calling this machine
  await context.route(/\/menu\/[A-Za-z0-9_-]+(\/widget\.js)?$/, async (r) => r.fulfill({ response: await r.fetch() }));
  const shop = await context.newPage();
  const problems: string[] = [];
  shop.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  await shop.goto(`http://localhost:${port}/shop-site/menu.html`);
  expect(new URL(shop.url()).origin).not.toBe(new URL(page.url()).origin);
  await expect(shop.locator("#list")).toContainText(flavor);
  await expect(shop.locator("#list")).toContainText("Ice cream");
  await expect(shop.locator(`[data-levelstone-item]`)).not.toContainText("Sold out");

  await page.goto(itemUrl, { waitUntil: "networkidle" });
  await label(page, "How many tub there are").fill("0");
  await page.getByLabel("At", { exact: true }).selectOption({ label: "Walnut St" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(seen(page, /Saved\. 0 tub/)).toBeVisible();

  await shop.waitForTimeout(31_000); // the feed may be cached for 30 seconds
  await shop.reload();
  await expect(shop.locator("[data-levelstone-item]")).toContainText("Sold out");
  await expect(shop.locator("#list .ls-sold-out")).toContainText(flavor);
  await expect(shop.locator("li", { hasText: "Vanilla" })).not.toContainText("Sold out");
  expect(problems).toEqual([]);
});
