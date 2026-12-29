import { test, expect, asDemo, seen, label, freshEmail, lastEmail, expectAccessible, expectNoSideScroll, signUpAndConfirm } from "./fixtures";

test.describe.configure({ mode: "serial" });

test("STAFF-1 a shop staff login: their own Home and menu, and nothing about money", async ({ browser }) => {
  test.setTimeout(180_000);
  const email = freshEmail("counter");
  const admin = await browser.newContext(asDemo);
  const page = await admin.newPage();
  await page.goto("/settings/users", { waitUntil: "networkidle" });
  const form = page.getByRole("form", { name: "Invite someone" });
  await form.getByRole("textbox", { name: "Email" }).fill(email);
  await form.getByRole("combobox", { name: "Role" }).selectOption("staff");
  await form.getByRole("button", { name: "Send invitation" }).click();
  await expect(seen(page, `Invitation sent to ${email}`)).toBeVisible();
  const link = (await lastEmail(email)).links.find((l) => l.includes("/invite?token="))!;

  const them = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  const p = await them.newPage();
  await p.goto(link);
  await expect(seen(p, /as Shop staff/)).toBeVisible();
  await signUpAndConfirm(p, email);
  await p.getByRole("button", { name: "Join Juniper Lane Design Co." }).click();
  await p.waitForURL(/\/\?joined=1/);
  await p.waitForLoadState("networkidle");

  // Home: the day's jobs, no money
  await expect(p.getByRole("link", { name: "Scan stock" })).toBeVisible();
  await expect(p.getByRole("heading", { name: "Today’s checklists" })).toBeVisible();
  await expect(p.getByRole("heading", { name: "Notes from the last shift" })).toBeVisible();
  await label(p, /Leave a note for the next shift/).fill("Freezer 2 is noisy");
  await p.getByRole("button", { name: "Leave the note" }).click();
  await expect(p.getByRole("list", { name: "Shift notes" }).getByText("Freezer 2 is noisy")).toBeVisible();
  await expect(p.getByText("Money owed to you")).toHaveCount(0);
  await expect(p.getByText("Bank accounts (in your books)")).toHaveCount(0);
  await expect(p.getByRole("button", { name: "New" })).toHaveCount(0);
  await expect(p.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expectAccessible(p);
  await expectNoSideScroll(p);
  await p.getByRole("button", { name: "Open navigation" }).click();
  const nav = p.getByRole("dialog", { name: "Navigation" });
  await expect(nav.getByRole("link")).toHaveText(["Home", "Stock", "Checklists", "Catering", "Feedback", "Rewards", "Recipes", "Training"]);
  await nav.getByRole("link", { name: "Stock" }).click();
  await p.waitForURL(/\/stock$/);
  await expect(p.getByRole("heading", { name: "Stock", level: 1 })).toBeVisible();
  await expect(p.getByRole("link", { name: "Add an item" })).toHaveCount(0);

  // anything else sends them home
  for (const url of ["/banking", "/sales", "/reports/profit-and-loss", "/settings", "/stock/square", "/catering/form", "/rewards/insights", "/recipes/costs"]) {
    await p.goto(url, { waitUntil: "networkidle" });
    await expect(p, url).toHaveURL(/\/$/);
  }
  await p.goto("/checklists", { waitUntil: "networkidle" });
  await expect(p.getByRole("link", { name: "Edit lists" })).toHaveCount(0);
  await p.goto("/stock/scan", { waitUntil: "networkidle" });
  await expect(p.getByRole("heading", { name: "Scan stock" })).toBeVisible();
  await p.goto("/catering/new", { waitUntil: "networkidle" });
  await expect(p.getByRole("button", { name: "Save order" })).toBeVisible();
  await admin.close();
  await them.close();
});

test.describe("as the owner", () => {
  test.use(asDemo);
  test("REQ-1 the catering form on the shop's own website, then booked from Catering", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto("/catering/form", { waitUntil: "networkidle" });
  const on = page.getByRole("button", { name: "Turn on the form" });
  if (await on.isVisible()) await on.click();
  await expect(page.getByRole("link", { name: "Open the form" })).toBeVisible();
  await expectAccessible(page);
  const code = (await page.getByLabel("A. The form right on your page").textContent())!;
  expect(code).toMatch(/<iframe id="levelstone-book" src="http:\/\/localhost:\d+\/book\/[A-Za-z0-9_-]{16,}"/);

  // the shop's own website, on another origin
  const port = String(Number(new URL(page.url()).port) + 1);
  const site = `<!doctype html><html><head><title>Miller's Workz catering</title></head><body><h1>Catering</h1>${code}</body></html>`;
  const visitor = await context.browser()!.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  await visitor.route(`http://localhost:${port}/shop-site/**`, (r) => r.fulfill({ contentType: "text/html", body: site }));
  // the frame's calls to Levelstone go through here, with Levelstone's own headers: the browser blocks a
  // made-up site from framing this machine's own address, which the real, public Levelstone isn't
  await visitor.route(`${new URL(page.url()).origin}/**`, async (r) => r.fulfill({ response: await r.fetch() }));
  const v = await visitor.newPage();
  await v.goto(`http://localhost:${port}/shop-site/catering.html`);
  const f = v.frameLocator("#levelstone-book");
  await expect(f.getByRole("heading", { name: /Book Juniper Lane Design Co for your event/ })).toBeVisible();
  const when = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  await f.getByLabel("Your name").fill("Riverside Library");
  await f.getByLabel("Email").fill("events@library.example.test");
  await f.getByLabel("Date of the event").fill(when);
  await f.getByLabel("How many guests (optional)").fill("75");
  await f.getByLabel("What would you like? (optional)").fill("Cone bar, three flavors");
  await f.getByRole("button", { name: "Send request" }).click();
  await expect(f.getByRole("status")).toContainText("we have your request");
  // the frame grew to fit, so the visitor's page doesn't scroll inside a box
  expect(await v.locator("#levelstone-book").evaluate((e) => parseInt((e as HTMLElement).style.height || "0"))).toBeGreaterThan(200);
  await visitor.close();

  await page.goto("/catering", { waitUntil: "networkidle" });
  const req = page.getByRole("list", { name: "Catering requests" }).getByRole("listitem").filter({ hasText: "Riverside Library" });
  await expect(req).toContainText("75 guests");
  await expectAccessible(page);
  await req.getByRole("link", { name: "Book it" }).click();
  await page.waitForURL(/\/catering\/new\?request=/);
  await expect(seen(page, /From a request on your website/)).toBeVisible();
  await expect(page.getByLabel("Customer’s name")).toHaveValue("Riverside Library");
  await expect(page.getByLabel("Guests (optional)")).toHaveValue("75");
  await page.getByLabel("Product or service").first().selectOption({ index: 1 });
  await page.getByLabel("Price each").first().fill("4.50");
  await page.getByRole("button", { name: "Save order" }).click();
  await page.waitForURL(/\/catering\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: /Riverside Library/ })).toBeVisible();
  await page.goto("/catering", { waitUntil: "networkidle" });
  await expect(page.getByRole("list", { name: "Catering requests" }).getByText("Riverside Library")).toHaveCount(0);
});
});
