import { test, expect, asDemo, seen, label, expectAccessible } from "./fixtures";

test.describe.configure({ mode: "serial" });
test.use(asDemo);
const uniq = () => Math.random().toString(36).slice(2, 7);

test("EX-1 a recipe card with allergens, the allergen filter and the printable chart", async ({ page }) => {
  const name = `Mango Tango ${uniq()}`;
  await page.goto("/recipes", { waitUntil: "networkidle" });
  await expectAccessible(page);
  await page.getByRole("link", { name: "New card" }).first().click();
  await page.waitForURL("/recipes/new");
  await label(page, "Name").fill(name);
  await label(page, "Kind").fill("Loaded teas");
  await label(page, "Size (optional)").fill("24 oz");
  await label(page, "What goes in (optional)").fill("1 scoop Lift Off\n2 pumps mango");
  await label(page, "How to make it (optional)").fill("Fill with ice\nAdd syrups\nTop with water");
  await page.getByRole("radiogroup", { name: "Caffeine" }).getByText("Contains", { exact: true }).click();
  await page.getByRole("radiogroup", { name: "Milk" }).getByText("May contain").click();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add card" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(page.getByRole("list").filter({ hasText: "Add syrups" }).getByRole("listitem")).toHaveText(["Fill with ice", "Add syrups", "Top with water"]);
  await expect(seen(page, "Caffeine")).toBeVisible();
  await expectAccessible(page);

  await page.goto("/recipes", { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
  await page.getByRole("button", { name: "Milk", exact: true }).click();
  await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("without milk");

  await page.goto("/recipes/allergens", { waitUntil: "networkidle" });
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row.getByLabel("contains")).toHaveCount(1);
  await expect(row.getByLabel("may contain")).toHaveCount(1);
  await expectAccessible(page);
});

test("EX-2 the training list, and who has finished", async ({ page }) => {
  await page.goto("/training", { waitUntil: "networkidle" });
  const start = page.getByRole("button", { name: "Add the suggested training list" });
  if (await start.isVisible()) await start.click();
  await expect(page.getByRole("heading", { name: /The list \(\d+\)/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Who’s finished" })).toBeVisible();
  const add = page.getByRole("form", { name: "Add a training job" });
  await add.getByLabel("What they learn").fill(`Clean the dipping wells ${uniq()}`);
  await add.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("list", { name: "Training jobs" })).toContainText("Clean the dipping wells");
  await expectAccessible(page);
});

test("EX-4 break-even from a fixed cost, and the off-season planner", async ({ page }) => {
  await page.goto("/reports/break-even", { waitUntil: "networkidle" });
  const add = page.getByRole("form", { name: "Add a fixed cost" });
  await add.getByLabel("What").fill(`Rent ${uniq()}`);
  await add.getByLabel("A month").fill("1500");
  await add.getByRole("button", { name: "Add the cost" }).click();
  await expect(seen(page, /^Added Rent/)).toBeVisible();
  await expect(page.getByText("a day to break even").first()).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Off-season planner" }).first().click();
  await page.waitForURL("/reports/off-season");
  await expect(page.getByRole("table")).toContainText("Left over");
  await expectAccessible(page);
});

test("EX-5 flavor of the week with its post, the flavor planner and the price check", async ({ page }) => {
  const flavor = `Peach Cobbler ${uniq()}`;
  await page.goto("/stock/menu", { waitUntil: "networkidle" });
  const f = page.getByRole("form", { name: "Flavor of the week" });
  await f.getByLabel("Flavor").fill(flavor);
  await f.getByLabel("A line about it (optional)").fill("With graham crumble.");
  await f.getByRole("button", { name: /Show it|Change it/ }).click();
  await expect(seen(page, `${flavor} is flavor of the week`)).toBeVisible();
  await expect(page.getByLabel("A post for Facebook or Instagram")).toHaveValue(new RegExp(`This week’s flavor at .*: ${flavor}! With graham crumble\\.`));
  await expectAccessible(page);

  await page.goto("/stock/planner", { waitUntil: "networkidle" });
  const month = page.getByRole("form", { name: /Add a flavor to/ }).nth(1);
  await month.getByLabel("Flavor").fill(flavor);
  await month.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("list", { name: /Flavors in/ }).first()).toContainText(flavor);
  await expectAccessible(page);

  await page.goto("/stock/prices", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Price check", level: 1 })).toBeVisible();
  await expectAccessible(page);
});

test("EX-6 what a recipe costs to make; the break-even alert setting and the new alert choices", async ({ page }) => {
  const name = `Cost test ${uniq()}`;
  await page.goto("/recipes/new", { waitUntil: "networkidle" });
  await label(page, "Name").fill(name);
  await page.getByRole("button", { name: "Add card" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Add what it costs to make" }).click();
  await page.waitForURL(/\/cost$/);
  const line = page.getByRole("list", { name: "What it costs to make" }).getByRole("listitem").first();
  await line.getByLabel("What").fill("24 oz cup and lid");
  await line.getByLabel("How many").fill("1");
  await line.getByLabel("Cost each").fill("0.50");
  await page.getByRole("button", { name: "Add a line" }).click();
  const second = page.getByRole("list", { name: "What it costs to make" }).getByRole("listitem").nth(1);
  await second.getByLabel("What").fill("Syrup");
  await second.getByLabel("How many").fill("1/4");
  await second.getByLabel("Cost each").fill("2.00");
  await label(page, "It sells for").fill("5.00");
  await expect(page.getByRole("status").filter({ hasText: "to make" })).toContainText("Costs $1.00 to make, leaving $4.00 (80%)");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save the costs" }).click();
  await page.waitForURL(/\/recipes\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("region", { name: /Cost to make/ })).toContainText("$4.00 (80%)");

  await page.goto("/recipes/costs", { waitUntil: "networkidle" });
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("80%");
  await expectAccessible(page);

  await page.goto("/reports/break-even", { waitUntil: "networkidle" });
  await label(page, /Alert me when a shop is this far behind/).fill("500");
  await page.getByRole("form", { name: "Costs that rise with sales" }).getByRole("button", { name: "Save" }).click();
  await expect(seen(page, "Saved")).toBeVisible();
  await page.goto("/stock/alerts", { waitUntil: "networkidle" });
  await expect(page.getByRole("checkbox", { name: "A catering order is tomorrow" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "A shop falls behind its break-even" })).toBeVisible();
});

test("EX-8 shift notes on Home, and price suggestions", async ({ page }) => {
  const note = `Out of mango ${uniq()}`;
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Shift notes" })).toBeVisible();
  await label(page, /Leave a note for the next shift/).fill(note);
  await page.getByRole("button", { name: "Leave the note" }).click();
  await expect(seen(page, "Note left for the next shift")).toBeVisible();
  const item = page.getByRole("list", { name: "Shift notes" }).getByRole("listitem").filter({ hasText: note });
  await expect(item).toBeVisible();
  await item.getByRole("button", { name: "Done" }).click();
  await expect(seen(page, "Marked done")).toBeVisible();
  await page.getByRole("list", { name: "Shift notes" }).getByRole("listitem").filter({ hasText: note }).getByRole("button", { name: "Delete note" }).click();
  await expect(page.getByRole("list", { name: "Shift notes" }).getByText(note)).toHaveCount(0);
  await expectAccessible(page);

  await page.goto("/recipes/costs", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Price suggestions" })).toBeVisible();
  await label(page, "Keep at least this margin (%)").fill("95");
  await label(page, "Round prices up to").selectOption("99");
  const use = page.getByRole("table", { name: "Suggested prices" }).getByRole("button", { name: /^Use \$/ }).first();
  await expect(use).toBeVisible();
  await use.click();
  await expect(seen(page, /now sells for \$\d+\.(49|99) here/)).toBeVisible();
  await expectAccessible(page);
});
