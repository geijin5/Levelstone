import { test, expect, asDemo, asViewer, seen, expectAccessible } from "./fixtures";

// Reports → Profit and loss → Customize, and the mileage log behind its Mileage line.

test.describe("as an admin", () => {
  test.use(asDemo);

  test("PL-1 hide an account, rename one, add the mileage line; log a trip; back to standard", async ({ page }) => {
    // an expense account with activity this year, from the standard report
    await page.goto("/reports/profit-and-loss");
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible();
    const texts = await rows.allInnerTexts();
    const start = texts.findIndex((t) => t.trim() === "Expenses");
    const [hideName] = texts[start + 1].split("\t");
    const [renameName] = texts[start + 2].split("\t");
    expect(hideName && renameName && !hideName.startsWith("Total")).toBeTruthy();

    // the mileage log: one business trip
    await page.goto("/expenses/mileage");
    await expect(page.getByRole("heading", { name: "Mileage", level: 1 })).toBeVisible();
    await expectAccessible(page);
    const form = page.getByRole("form", { name: "Add a trip" });
    await form.getByRole("spinbutton", { name: "Miles", exact: true }).fill("123.4");
    await form.getByRole("textbox", { name: "From", exact: true }).fill("Shop");
    await form.getByRole("textbox", { name: "To", exact: true }).fill("Propane depot");
    await form.getByRole("button", { name: "Add trip" }).click();
    await expect(seen(page, "Trip added: 123.4 miles")).toBeVisible();
    await expect(page.getByRole("cell", { name: "Shop to Propane depot", exact: true }).first()).toBeVisible();

    // customize
    await page.goto("/reports/profit-and-loss");
    await page.getByRole("link", { name: "Customize" }).click();
    await page.waitForURL("/reports/profit-and-loss/customize");
    await expect(page.getByRole("heading", { name: "Customize profit and loss", level: 1 })).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel("Title").fill("Shop profit and loss");
    await page.getByRole("checkbox", { name: `Show ${hideName}`, exact: true }).click();
    await page.getByLabel(`Name on the report for ${renameName}`, { exact: true }).fill("Propane");
    await page.getByRole("checkbox", { name: /Add a mileage line/ }).click();
    await page.getByRole("checkbox", { name: /Show every account/ }).click();
    await page.getByRole("button", { name: "Save layout" }).click();
    await page.waitForURL("/reports/profit-and-loss");
    await expect(seen(page, "Profit and loss layout saved")).toBeVisible();

    await expect(page.getByRole("heading", { name: "Shop profit and loss", level: 1 })).toBeVisible();
    const table = page.locator("table");
    await expect(table.getByRole("cell", { name: hideName, exact: true })).toHaveCount(0);
    await expect(table.getByRole("cell", { name: "Propane", exact: true })).toBeVisible();
    await expect(table.getByRole("cell", { name: "Mileage", exact: true })).toBeVisible();
    await expect(seen(page, new RegExp(`^Left out: ${hideName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(expenses\\)`))).toBeVisible();
    await expect(seen(page, /^Mileage: [\d,.]+ miles of business trips/)).toBeVisible();
    // the standard layout is one click away, and the CSV follows the layout
    await page.getByRole("link", { name: "Show the standard layout" }).click();
    await expect(page.getByRole("heading", { name: "Profit and loss", level: 1 })).toBeVisible();
    await expect(table.getByRole("cell", { name: hideName, exact: true })).toBeVisible();
    const csv = await page.request.get("/reports/profit-and-loss/export");
    expect(await csv.text()).toContain("Shop profit and loss");

    // back to standard, so other tests see the usual report
    await page.goto("/reports/profit-and-loss/customize");
    await page.getByRole("button", { name: "Back to standard" }).click();
    await page.waitForURL("/reports/profit-and-loss");
    await expect(page.getByRole("heading", { name: "Profit and loss", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Show the standard layout" })).toHaveCount(0);
  });
});

test.describe("as a viewer", () => {
  test.use(asViewer);

  test("PL-2 a viewer reads the report but can't customize it", async ({ page }) => {
    await page.goto("/reports/profit-and-loss");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Customize" })).toHaveCount(0);
    await page.goto("/reports/profit-and-loss/customize");
    await expect(seen(page, /doesn't let you customize reports/)).toBeVisible();
  });
});
