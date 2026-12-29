import { test, expect, asDemo, seen, label, freshEmail, expectAccessible, expectNoSideScroll } from "./fixtures";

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

test("EX-3 a customer joins the rewards club on their phone; the counter punches their card", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto("/rewards", { waitUntil: "networkidle" });
  const on = page.getByRole("button", { name: "Turn on the rewards club" });
  if (await on.isVisible()) await on.click();
  const link = (await page.getByLabel("Sign-up link").textContent())!;
  expect(link).toMatch(/\/r\/[A-Za-z0-9_-]{16,}$/);
  await expectAccessible(page);

  const them = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  const p = await them.newPage();
  await p.goto(link);
  await expect(p.getByRole("heading", { name: /Join the .* rewards club/ })).toBeVisible();
  await expectAccessible(p);
  const name = `Robin ${uniq()}`;
  await label(p, "Your name").fill(name);
  await label(p, "Email").fill(freshEmail("robin"));
  await p.getByLabel("Month").selectOption({ label: "July" });
  await p.getByLabel("Day").selectOption("10");
  await p.getByRole("button", { name: "Get my card" }).click();
  await p.waitForURL(/\/card\/[A-Za-z0-9_-]{16,}\?new=1$/);
  await expect(p.getByRole("status")).toContainText("You’re in!");
  await expect(p.getByRole("img", { name: "0 of 9 punches" })).toBeVisible();
  await expect(p.getByRole("img", { name: /code, for the counter to scan/ })).toBeVisible();
  await expectAccessible(p);
  await expectNoSideScroll(p);
  const card = p.url().replace("?new=1", "");
  await them.close();

  await page.goto("/rewards/scan", { waitUntil: "networkidle" });
  await page.getByPlaceholder("Name, email or phone").fill(name);
  await page.getByRole("list", { name: "Members" }).getByRole("link", { name: new RegExp(name) }).click();
  await page.waitForURL(/\/rewards\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "One more" }).click();
  await page.getByRole("button", { name: "Add 2 punches" }).click();
  await expect(seen(page, "2 punches added")).toBeVisible();
  await expect(page.getByRole("img", { name: "2 of 9 punches" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Undo my last change" }).click();
  await expect(page.getByRole("img", { name: "0 of 9 punches" })).toBeVisible();

  // the customer's card shows the punch too
  await page.getByRole("button", { name: "Punch the card" }).click();
  await expect(page.getByRole("img", { name: "1 of 9 punches" })).toBeVisible();
  const again = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const p2 = await again.newPage();
  await p2.goto(card);
  await expect(p2.getByRole("img", { name: "1 of 9 punches" })).toBeVisible();
  await again.close();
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

test("EX-7 a mobile number on sign-up and at the counter, and the Square register section", async ({ page, browser }) => {
  await page.goto("/rewards", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "On the Square register" })).toBeVisible();
  const link = (await page.getByLabel("Sign-up link").textContent())!;
  const them = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  const p = await them.newPage();
  await p.goto(link);
  const name = `Jordan ${uniq()}`;
  await label(p, "Your name").fill(name);
  await label(p, "Email").fill(freshEmail("jordan"));
  await label(p, "Mobile number (optional)").fill("555 12");
  await p.getByRole("button", { name: "Get my card" }).click();
  await expect(seen(p, "Enter a mobile number like (555) 123-4567")).toBeVisible();
  const digits = String(Math.floor(1000000 + Math.random() * 8999999));
  await label(p, "Mobile number (optional)").fill(`(555) ${digits.slice(0, 3)}-${digits.slice(3)}`);
  await p.getByRole("button", { name: "Get my card" }).click();
  await p.waitForURL(/\/card\//);
  await them.close();

  await page.goto("/rewards/scan", { waitUntil: "networkidle" });
  await page.getByPlaceholder("Name, email or phone").fill(digits.slice(0, 3) + digits.slice(3));
  await page.getByRole("list", { name: "Members" }).getByRole("link", { name: new RegExp(name) }).click();
  await page.waitForURL(/\/rewards\/[0-9a-f-]{36}$/);
  await expect(page.getByText(`Mobile (555) ${digits.slice(0, 3)}-${digits.slice(3)}`)).toBeVisible();
  await page.getByRole("button", { name: "Change" }).click();
  await page.getByRole("form", { name: "Mobile number" }).getByLabel("Mobile number").fill("");
  await page.getByRole("form", { name: "Mobile number" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("No mobile number.")).toBeVisible();
  await expectAccessible(page);
});

test("EX-8 shift notes on Home, rewards insights, check your punches, and price suggestions", async ({ page, browser }) => {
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

  await page.goto("/rewards", { waitUntil: "networkidle" });
  const link = (await page.getByLabel("Sign-up link").textContent())!;
  await expect(page.getByRole("heading", { name: "“Check your punches” on your website" })).toBeVisible();
  await page.getByRole("link", { name: "Insights" }).click();
  await page.waitForURL("/rewards/insights");
  await expect(page.getByText("Came in, last 30 days")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your regulars" })).toBeVisible();
  await expectAccessible(page);
  await expectNoSideScroll(page);

  const them = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  const p = await them.newPage();
  const res = await p.goto(`${link}/lookup`);
  expect(res!.headers()["content-security-policy"]).toContain("frame-ancestors *");
  await expect(p.getByRole("heading", { name: "Check your punches" })).toBeVisible();
  await label(p, "Your mobile number or email").fill(freshEmail("nobody"));
  await p.getByRole("button", { name: "Email me my card" }).click();
  await expect(p.getByText("Check your email.")).toBeVisible();
  await expectAccessible(p);
  await them.close();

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
