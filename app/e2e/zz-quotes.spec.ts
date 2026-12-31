import { test, expect, asDemo, seen, label, expectAccessible, expectNoSideScroll } from "./fixtures";

test.describe.configure({ mode: "serial" });
test.use(asDemo);
const uniq = () => Math.random().toString(36).slice(2, 7);

test("QE-1 a catering quote: link made on the order, accepted by the customer, shown on the order", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const title = `Garden party ${uniq()}`;
  await page.goto("/catering/new", { waitUntil: "networkidle" });
  await page.getByLabel("Name", { exact: true }).fill(title);
  const newCust = page.getByRole("button", { name: "New customer" });
  if (await newCust.isVisible()) await newCust.click();
  await label(page, "Customer’s name").fill("Garden Club");
  await label(page, "Date").fill("2027-08-14");
  await label(page, "Guests (optional)").fill("30");
  await page.getByLabel("Product or service").first().selectOption({ index: 1 });
  await page.getByLabel("Qty").first().fill("30");
  await page.getByLabel("Price each").first().fill("4.00");
  await label(page, "Deposit to book it (optional)").fill("50");
  await page.getByRole("button", { name: "Save order" }).click();
  await page.waitForURL(/\/catering\/[0-9a-f-]{36}$/);
  const orderUrl = page.url();

  // no email on the customer: make a link instead
  await expect(page.getByRole("button", { name: "Email the quote" })).toBeDisabled();
  await page.getByRole("button", { name: "Make a link to send yourself" }).click();
  await expect(seen(page, "Link ready: copy it below")).toBeVisible();
  await expectAccessible(page);
  const url = (await page.getByLabel("Quote link").textContent())!.trim();
  expect(url).toMatch(/\/q\/[A-Za-z0-9_-]{30,}$/);

  // the customer, not signed in, on a phone
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c = await guest.newPage();
  await c.goto(url, { waitUntil: "networkidle" });
  await expect(c.getByRole("heading", { name: `Quote: ${title}`, level: 1 })).toBeVisible();
  await expect(c.getByText("$120.00").first()).toBeVisible();
  await expect(c.getByText("Deposit to book the date")).toBeVisible();
  await expectAccessible(c);
  await expectNoSideScroll(c);
  await c.getByLabel("Your name").fill("Pat Green");
  await c.getByLabel("A note (optional)").fill("Could you bring napkins?");
  await c.getByRole("button", { name: "Accept the quote" }).click();
  await expect(c.getByText("Accepted by Pat Green")).toBeVisible();
  await guest.close();

  await page.goto(orderUrl, { waitUntil: "networkidle" });
  await expect(seen(page, /Pat Green, .*at \$120\.00/)).toBeVisible();
  await expect(seen(page, "“Could you bring napkins?”")).toBeVisible();
});

test("QE-2 the events calendar: added, on Home the week before, removed", async ({ page }) => {
  const name = `Street fair ${uniq()}`;
  await page.goto("/reports", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /Events calendar/ }).click();
  await page.waitForURL("/reports/events");
  await expectAccessible(page);
  const form = page.getByRole("form", { name: "Add an event" });
  await form.getByLabel("Event").fill(name);
  const today = new Date();
  const soon = new Date(today.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  await form.getByLabel("First day").fill(soon);
  await form.getByLabel("Kind").selectOption("fair");
  await form.getByLabel("Notes (optional)").fill("Bring extra cones");
  await form.getByRole("button", { name: "Add the event" }).click();
  await expect(seen(page, `Added ${name}`)).toBeVisible();
  await expect(page.getByRole("list", { name: "Coming up" })).toContainText(name);

  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.getByRole("list", { name: "Events coming up" })).toContainText(name);

  await page.goto("/reports/events", { waitUntil: "networkidle" });
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(seen(page, "Event removed")).toBeVisible();
});
