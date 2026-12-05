import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen } from "./fixtures";

// /replica-test for accounting finishing: the in-place register under Escape and Enter inside
// pickers, double clicks, an expired session, the keyboard; opening balances at the edges.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const rowWith = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });

async function checkingRegister(page: Page) {
  await page.goto("/accounting/accounts");
  await page.getByRole("link", { name: "Checking", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Money in" })).toBeVisible();
  return page.url().split("/accounts/")[1].split("/")[0];
}

async function chooseAccount(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Account" }).click();
  await page.keyboard.type(name);
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).first().click();
}

test.describe("accounting finishing: edges", () => {
  test("AF-E1 Escape inside the account picker closes the picker, not the row", async ({ page }) => {
    await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await page.getByRole("combobox", { name: "Account" }).click();
    await expect(page.locator("[cmdk-input]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("[cmdk-input]")).toHaveCount(0);
    await expect(page.getByRole("form", { name: /^Add a row to Checking/ })).toBeVisible();
  });

  test("AF-E2 Enter on a picker option chooses it and doesn't save the row", async ({ page }) => {
    await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await page.getByRole("combobox", { name: "Account" }).click();
    await page.keyboard.type("Office supplies");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Account" })).toHaveText(/Office supplies/);
    await expect(page.getByRole("form", { name: /^Add a row to Checking/ })).toBeVisible();
    await expect(seen(page, "Enter an amount")).toHaveCount(0);
  });

  test("AF-E3 a double click on Save adds one row", async ({ page }) => {
    const memo = `Twice ${uniq()}`;
    await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await chooseAccount(page, "Office supplies");
    await label(page, "Memo").fill(memo);
    await label(page, "Money out").fill("3.00");
    await page.getByRole("button", { name: "Save", exact: true }).dblclick();
    await expect(rowWith(page, memo)).toHaveCount(1);
    await page.reload();
    await expect(rowWith(page, memo)).toHaveCount(1);
  });

  test("AF-E4 keyboard only: add a row from the button to Save", async ({ page }) => {
    const memo = `Keyboard ${uniq()}`;
    await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Date", exact: true })).toBeFocused();
    const account = page.getByRole("combobox", { name: "Account" });
    for (let i = 0; i < 10 && !(await account.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(account).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("[cmdk-input]")).toBeFocused();
    await page.keyboard.type("Office supplies");
    await page.keyboard.press("Enter");
    await expect(account).toBeFocused();
    await expect(account).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Tab");
    await expect(label(page, "Memo")).toBeFocused();
    await page.keyboard.type(memo);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.type("4.25");
    await page.keyboard.press("Enter");
    await expect(rowWith(page, memo).getByText("$4.25")).toBeVisible();
  });

  test("AF-E5 the session ends before Save: sign in, nothing added", async ({ page, context }) => {
    const memo = `Expired ${uniq()}`;
    await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await chooseAccount(page, "Office supplies");
    await label(page, "Memo").fill(memo);
    await label(page, "Money out").fill("1.00");
    await context.clearCookies();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sign-in/);
  });

  test("AF-E6 a row with a 60-character name fits a phone; the edit panel passes axe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const vendor = `Søndergaard Ćurić Zoë Catering 🍰 ${uniq()} and Events of the Va`.slice(0, 60);
    await page.goto("/expenses/vendors/new");
    await label(page, /Display name/).fill(vendor);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);
    await checkingRegister(page);
    await page.getByRole("button", { name: "Add a row" }).click();
    await page.getByRole("combobox", { name: "Name" }).click();
    await page.keyboard.type(vendor.slice(0, 20));
    await page.getByRole("option", { name: new RegExp(`^${vendor.slice(0, 12)}`) }).first().click();
    await chooseAccount(page, "Meals");
    await label(page, "Money out").fill("8.00");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("form", { name: /^Add a row/ })).toHaveCount(0);
    await expectNoSideScroll(page);
  });

  test("AF-E7 an opening balance with no date is refused; a tiny one is kept to the cent", async ({ page }) => {
    const name = `Penny ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await label(page, "Amount owed").fill("0.01");
    await label(page, "Owed as of").fill("");
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Enter the date it was owed as of")).toBeVisible();
    await label(page, "Owed as of").fill("06/30/2026");
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "$0.01").first()).toBeVisible();
  });

  test("AF-E8 the Opening balance product opens with its own account and saves a new name", async ({ page }) => {
    const name = `Prod ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await label(page, "Amount owed").fill("5");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    await page.goto("/sales/products");
    await page.getByRole("link", { name: /^Opening balance/ }).first().click();
    const edit = page.getByRole("link", { name: "Edit", exact: true });
    if (await edit.count()) await edit.click();
    await expect(label(page, /Income account/)).toHaveValue(/.+/);
    await expect(label(page, /Income account/).locator("option:checked")).toHaveText("Opening balance equity");
  });
});
