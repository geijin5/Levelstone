import { test, expect, asDemo, label, seen, expectAccessible, expectNoSideScroll } from "./fixtures";

test.use(asDemo);
test.describe.configure({ mode: "serial" });

test("OPS-1 an opening checklist on a phone: ticks, a warm freezer, a note, finished", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Checklists" }).first().click();
  await page.waitForURL(/\/checklists/);
  await page.waitForLoadState("networkidle");
  const opening = page.getByRole("main").getByRole("listitem").filter({ hasText: /^Opening/ });
  const starter = page.getByRole("button", { name: "Add opening and closing lists" });
  await expect(starter.or(opening)).toBeVisible();
  if (await starter.isVisible()) await starter.click();
  await expect(opening).toBeVisible();
  await expectAccessible(page);
  await opening.getByRole("button", { name: "Start" }).click();
  await page.waitForURL(/\/checklists\/runs\//);
  await expect(page.getByRole("heading", { name: "Opening" })).toBeVisible();

  await label(page, "Dipping freezer temperature").fill("18");
  await page.getByRole("listitem").filter({ hasText: "Dipping freezer temperature" }).getByRole("button", { name: "Save" }).click();
  await expect(seen(page, /Outside -10 to 10°F/)).toBeVisible();
  await label(page, "Walk-in or storage freezer temperature").fill("-5");
  await page.getByRole("listitem").filter({ hasText: "Walk-in or storage" }).getByRole("button", { name: "Save" }).click();
  await label(page, "Fridge temperature").fill("38");
  await page.getByRole("listitem").filter({ hasText: "Fridge temperature" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/at \d+:\d\d/)).toHaveCount(3);
  for (const job of ["Hand sink stocked with soap and towels", "Sanitizer buckets made up", "Scoops and dipper wells clean, water running", "Cones, cups, lids and straws stocked", "Tea and Red Bull fridge stocked", "Register on and card reader working"]) {
    await page.getByRole("checkbox", { name: job }).click();
    await expect(page.getByRole("checkbox", { name: job })).toBeChecked();
  }
  await expect(seen(page, "9 of 9")).toBeVisible();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(seen(page, /Add a note to say what was done/)).toBeVisible();
  await label(page, "What was done about it").fill("Moved tubs to the back freezer");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("button", { name: "Save note" })).toBeDisabled();
  await expectAccessible(page);
  await expectNoSideScroll(page);
  await page.getByRole("button", { name: "Finish" }).click();
  await page.waitForURL(/\/checklists(\?|$)/);
  await expect(seen(page, /Done by .* at \d+:\d\d/)).toBeVisible();
  await expect(seen(page, "1 reading off")).toBeVisible();

  await page.getByRole("link", { name: "Past days" }).click();
  await expect(page.getByRole("cell", { name: "1 off" }).first()).toBeVisible();
  await expectAccessible(page);
});

test("OPS-2 editing a list: add a job with a range", async ({ page }) => {
  await page.goto("/checklists/setup", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Closing" })).toBeVisible();
  const job = `Topping fridge ${Date.now().toString(36).slice(-4)}`;
  const forms = page.locator("form").filter({ has: page.getByLabel("New job") });
  const last = forms.nth(1);
  await last.getByLabel("New job").fill(job);
  await last.getByLabel("Kind").selectOption("number");
  await last.getByLabel("Highest OK").fill("41");
  await last.getByRole("button", { name: "Add" }).click();
  await expect(seen(page, new RegExp(`${job} · Reading, OK any to 41°F`))).toBeVisible();
  await expectAccessible(page);
});

test("OPS-3 alerts: choose email and send a test", async ({ page }) => {
  await page.goto("/stock", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Alerts" }).click();
  await page.waitForURL(/\/stock\/alerts/);
  await page.getByRole("checkbox", { name: /By email to/ }).click();
  await expect(page.getByRole("checkbox", { name: /By email to/ })).toBeChecked();
  await page.getByRole("checkbox", { name: "As a notification on my phone" }).click();
  await expect(seen(page, /No phones are set up yet/)).toBeVisible();
  await page.getByRole("button", { name: "Send me a test" }).click();
  await expect(seen(page, "Test sent by email")).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("checkbox", { name: /By email to/ })).toBeChecked();
  await expectAccessible(page);
});

test("OPS-4 sales and weather: the setup asks where each shop is", async ({ page }) => {
  await page.goto("/reports", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /Sales and weather/ }).click();
  await page.waitForURL(/\/reports\/weather/);
  await expect(seen(page, /only the shop’s map point is sent/)).toBeVisible();
  await expect(label(page, "Street address").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Get the weather" }).first()).toBeDisabled();
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSideScroll(page);
});

test("OPS-5 a weekly count on a phone: blind, then what's short", async ({ page }) => {
  test.setTimeout(180_000);
  // something to count
  await page.goto("/stock/new", { waitUntil: "networkidle" });
  await label(page, "Name").fill(`Count cones ${Date.now().toString(36).slice(-4)}`);
  await page.getByRole("radio", { name: /It comes with a barcode/ }).check();
  await label(page, "Barcode on the package").fill(`7${String(Date.now()).slice(-11)}`);
  await label(page, "Counted in").fill("box");
  await label(page, "On hand now (optional)").fill("6");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.waitForURL(/\/stock\/[0-9a-f-]{36}\?saved=1/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/stock", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Weekly count" }).click();
  await page.waitForURL(/\/stock\/count$/);
  await expectAccessible(page);
  await page.getByRole("button", { name: "Start counting" }).click();
  await page.waitForURL(/\/stock\/count\/[0-9a-f-]{36}/);
  await page.waitForLoadState("networkidle");
  const name = (await page.locator("label[for=counted]").textContent())!;
  // what Stock expects isn't shown before counting
  await expect(page.getByText(/Stock expected/).filter({ visible: true })).toHaveCount(0);
  await expectAccessible(page);
  await expectNoSideScroll(page);
  await label(page, name).fill("0");
  await page.getByRole("button", { name: "Save and next" }).click();
  await expect(seen(page, new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: (matches|.* (fewer|more) than Stock expected)`))).toBeVisible();
  for (let k = 0; k < 80 && await page.getByRole("button", { name: "Skip" }).isVisible(); k++) {
    await page.getByRole("button", { name: "Skip" }).click();
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole("button", { name: "Finish the count" })).toBeVisible();
  await expect(seen(page, /^1 counted(, \d+ skipped)?\./)).toBeVisible();
  await expect(page.getByRole("heading", { name: /Fewer than expected/ })).toBeVisible();
  await page.getByRole("button", { name: "Finish the count" }).click();
  await expect(seen(page, /finished by/)).toBeVisible();
  await page.goto("/stock/count", { waitUntil: "networkidle" });
  await expect(page.getByRole("cell", { name: "demo@example.test" }).first()).toBeVisible();
});

test("OPS-6 season lists carry on across visits", async ({ page }) => {
  await page.goto("/checklists", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Add end-of-season and reopening lists" }).click();
  const close = page.getByRole("main").getByRole("listitem").filter({ hasText: /^End of season/ });
  await expect(close).toBeVisible();
  await close.getByRole("button", { name: "Start" }).click();
  await page.waitForURL(/\/checklists\/runs\//);
  await page.getByRole("checkbox", { name: "Dipping cabinets emptied, defrosted and cleaned" }).click();
  await expect(page.getByRole("checkbox", { name: "Dipping cabinets emptied, defrosted and cleaned" })).toBeChecked();
  await page.goto("/checklists", { waitUntil: "networkidle" });
  await expect(close.getByText(/1 of 13 done, started/)).toBeVisible();
  await expect(close.getByRole("link", { name: "Carry on" })).toBeVisible();
  await expectAccessible(page);
});

test("OPS-7 temperatures chart and the inspection pack", async ({ page }) => {
  await page.goto("/checklists", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Temperatures" }).click();
  await page.waitForURL(/\/checklists\/readings/);
  const chart = page.getByRole("img", { name: /Dipping freezer temperature.*OK -10 to 10°F/ });
  await expect(chart).toBeVisible();
  await expect(seen(page, "1 reading off")).toBeVisible();
  await chart.hover();
  await expect(seen(page, /18°F · outside the range/)).toBeVisible();
  await expectAccessible(page);
  await page.goto("/checklists/history", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Inspection pack for a month" }).click();
  await page.waitForURL(/\/checklists\/report/);
  await expect(seen(page, /Checklists and temperature records/)).toBeVisible();
  await expect(seen(page, "18°F (outside range)")).toBeVisible();
  await expect(seen(page, "Note: Moved tubs to the back freezer")).toBeVisible();
  await expectAccessible(page);
});
