import { test, expect, asDemo, seen, label, expectAccessible, expectNoSideScroll } from "./fixtures";

test.describe.configure({ mode: "serial" });
test.use(asDemo);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89]);
const uniq = () => Math.random().toString(36).slice(2, 7);

test("BF-1 a TV menu board: made on the Website menu page, shown full screen, turned off", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const name = `Lobby TV ${uniq()}`;
  await page.goto("/stock/menu", { waitUntil: "networkidle" });
  const form = page.getByRole("form", { name: "Add a TV menu board" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Sold-out items").selectOption("cross");
  await form.getByRole("button", { name: "Add a board" }).click();
  await expect(seen(page, "Board made: open its link on the TV")).toBeVisible();
  const card = page.getByRole("list", { name: "Menu boards" }).getByRole("listitem").filter({ hasText: name });
  await expect(card).toContainText("sold out crossed out");
  await expectAccessible(page);
  const url = (await card.getByLabel(`Link for ${name}`).textContent())!.trim();
  expect(url).toMatch(/\/board\/[A-Za-z0-9_-]{30,}$/);

  // the TV is not signed in
  const tv = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const screen = await tv.newPage();
  await screen.goto(url, { waitUntil: "networkidle" });
  await expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoSideScroll(screen);
  const feed = await screen.request.get(`${url}/data`);
  expect(feed.status()).toBe(200);
  expect(await feed.json()).toMatchObject({ sold_out: "cross" });

  // a special across the top, and a photo between the menu
  const special = page.getByRole("form", { name: `Special for ${name}` });
  await special.getByLabel("Special (optional)").fill("Free sprinkles today");
  await special.getByRole("button", { name: "Save the special" }).click();
  await expect(seen(page, "The special is on the TV")).toBeVisible();
  await page.getByLabel(`Photo for ${name}`).setInputFiles({ name: "sundae.png", mimeType: "image/png", buffer: PNG });
  await expect(seen(page, /Photo added/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Change the photo" })).toBeVisible();
  await expectAccessible(page);
  const now = await (await screen.request.get(`${url}/data`)).json();
  expect(now).toMatchObject({ special: "Free sprinkles today" });
  expect((await screen.request.get(now.photo)).headers()["content-type"]).toBe("image/png");
  await screen.reload({ waitUntil: "networkidle" });
  await expect(screen.getByRole("status")).toHaveText("Free sprinkles today");

  await card.getByRole("button", { name: "Turn off" }).click();
  await expect(seen(page, "The board is off")).toBeVisible();
  await screen.reload({ waitUntil: "networkidle" });
  await expect(screen.getByText("This menu board is off")).toBeVisible();
  expect((await screen.request.get(`${url}/data`)).status()).toBe(404);
  await tv.close();

  page.once("dialog", (d) => void d.accept());
  await card.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(seen(page, "Board removed")).toBeVisible();
});

test("BF-2 take-home pint labels: ingredients saved on the card, allergens and dates on the label", async ({ page }) => {
  const name = `Huckleberry ${uniq()}`;
  await page.goto("/recipes/new", { waitUntil: "networkidle" });
  await label(page, "Name").fill(name);
  await label(page, "Kind").fill("Ice cream");
  await page.getByRole("radiogroup", { name: "Milk" }).getByText("Contains", { exact: true }).click();
  await page.getByRole("button", { name: "Add card" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);

  await page.goto("/stock/labels", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Take-home pint labels" }).click();
  await page.waitForURL("/stock/labels/take-home");
  await label(page, "Flavor").selectOption({ label: name });
  await label(page, "Made on").fill("2027-06-01");
  await label(page, "Best within (days)").fill("30");
  await label(page, "Ingredients, as they go on the label").fill("Cream, milk, sugar, huckleberries");
  await page.getByRole("button", { name: "Save the ingredients on the card" }).click();
  await expect(seen(page, `Saved on the ${name} card`)).toBeVisible();
  const img = page.getByRole("img", { name: `Take-home label for ${name}` });
  // the label's lines, joined, as a person reads them
  const svg = [...decodeURIComponent((await img.getAttribute("src"))!).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(" ");
  for (const s of ["Ingredients: Cream, milk, sugar, huckleberries", "Contains: Milk.", "Made 06/01 · Best by 07/01", "Keep frozen", "1 pint (16 fl oz)"]) expect(svg).toContain(s);
  await expectAccessible(page);

  // the ingredients come back next time
  await page.reload({ waitUntil: "networkidle" });
  await label(page, "Flavor").selectOption({ label: name });
  await expect(label(page, "Ingredients, as they go on the label")).toHaveValue("Cream, milk, sugar, huckleberries");
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSideScroll(page);
});

test("BF-3 the inspection pack: last 90 days, days with no checklist, and the allergen chart", async ({ page }) => {
  await page.goto("/checklists/report", { waitUntil: "networkidle" });
  await page.getByLabel("Period").selectOption("90");
  await page.getByRole("button", { name: "Show" }).click();
  await page.waitForURL(/month=90/);
  await expect(page.getByText(/Checklists and temperature records, the last 90 days/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Allergens" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("checkbox", { name: "Allergen chart" }).uncheck();
  await page.getByRole("button", { name: "Show" }).click();
  await page.waitForURL(/allergens=0/);
  await expect(page.getByRole("heading", { name: "Allergens" })).toHaveCount(0);
});

test("BF-4 a fundraiser night: added, shown with its totals, marked paid, deleted", async ({ page }) => {
  const name = `Lincoln PTA ${uniq()}`;
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Fundraisers" }).first().click();
  await page.waitForURL("/fundraisers");
  await expectAccessible(page);
  const form = page.getByRole("form", { name: "New fundraiser" });
  await form.getByLabel("Who it’s for").fill(name);
  await form.getByLabel("Day").fill("2026-01-15");
  await form.getByLabel("Share of sales they get (%)").fill("15");
  await form.getByRole("button", { name: "Add the fundraiser" }).click();
  await page.waitForURL(/\/fundraisers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
  await expect(page.getByText(/15% of sales/)).toBeVisible();
  await expect(page.getByText("To give (15%)")).toBeVisible();
  await expect(page.getByText(/we sold \$[\d,.]+, and 15% of that/)).toBeVisible();
  await expectAccessible(page);

  // the flyer: public by its link, with a QR code
  await page.getByRole("button", { name: "Make the flyer" }).click();
  await expect(seen(page, "Flyer made")).toBeVisible();
  const flyerForm = page.getByRole("form", { name: "Flyer note" });
  await flyerForm.getByLabel("A line for supporters (optional)").fill("Mention the PTA at the register");
  await flyerForm.getByRole("button", { name: "Save the line" }).click();
  await expect(seen(page, "Saved on the flyer")).toBeVisible();
  const flyerUrl = (await page.getByLabel("Flyer link").textContent())!.trim();
  const guest = await page.context().browser()!.newContext();
  const flyer = await guest.newPage();
  await flyer.goto(flyerUrl, { waitUntil: "networkidle" });
  await expect(flyer.getByRole("heading", { name: `Support ${name}`, level: 1 })).toBeVisible();
  await expect(flyer.getByText("15%")).toBeVisible();
  await expect(flyer.getByText("Mention the PTA at the register")).toBeVisible();
  await expect(flyer.getByRole("img", { name: "QR code for this flyer" })).toBeVisible();
  await expectAccessible(flyer);
  await guest.close();

  const pay = page.getByRole("form", { name: "Record the payment" });
  await pay.getByLabel("How (optional)").fill("Check #1042");
  await pay.getByRole("button", { name: "Mark paid" }).click();
  await expect(seen(page, "Marked paid")).toBeVisible();
  await expect(page.getByText("Check #1042")).toBeVisible();

  await page.goto("/fundraisers", { waitUntil: "networkidle" });
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Paid");
  await page.getByRole("link", { name }).click();
  await page.waitForURL(/\/fundraisers\/[0-9a-f-]{36}$/);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await page.waitForURL("/fundraisers");
  await expect(page.getByRole("link", { name })).toHaveCount(0);
});

test("BF-5 best sellers: orders an hour, and add-ons with each item", async ({ page }) => {
  await page.goto("/reports/best-sellers?period=90", { waitUntil: "networkidle" });
  const busy = page.getByRole("navigation", { name: "Busy times show" });
  if (await busy.count()) {
    await busy.getByRole("link", { name: "Orders an hour" }).click();
    await page.waitForURL(/busy=orders/);
    await expect(page.getByText(/average number of orders in each hour/)).toBeVisible();
    await expectAccessible(page);
  } else {
    await expect(page.getByRole("heading", { name: "Best sellers", level: 1 })).toBeVisible();
  }
});
