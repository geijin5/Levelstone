import { test, expect, asDemo, label, seen, expectAccessible, expectNoSideScroll } from "./fixtures";
import { CREATE_MENU } from "../src/lib/screens";

// The New menu and everything it opens, on a phone; and paying with your own money from it.
test.use({ ...asDemo, viewport: { width: 390, height: 844 } });

const items = CREATE_MENU.flatMap((c) => c.items);

test("PHONE-1 the New menu fits a phone: every choice is on screen and easy to tap", async ({ page }) => {
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    await page.goto("/");
    await page.getByRole("button", { name: "New", exact: true }).click();
    const menu = page.getByRole("navigation", { name: "Create new" });
    for (const i of items) {
      const link = menu.getByRole("link", { name: i.label, exact: true });
      await link.scrollIntoViewIfNeeded();
      const b = (await link.boundingBox())!;
      expect(b.x, i.label).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, i.label).toBeLessThanOrEqual(size.width);
      expect(b.y + b.height, i.label).toBeLessThanOrEqual(size.height);
      expect(b.height, i.label).toBeGreaterThanOrEqual(44);
    }
    await expectNoSideScroll(page);
  }
  await expectAccessible(page);
});

test("PHONE-2 every form in the New menu fits: no sideways scrolling, squeezed boxes or overlaps", async ({ page }) => {
  test.setTimeout(120_000);
  const bad: string[] = [];
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const i of items) {
      await page.goto(i.href);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("main [aria-busy=true]")).toHaveCount(0);
      const wide = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("html, main *")]
        .filter((e) => (e.tagName === "HTML" || /auto|scroll/.test(getComputedStyle(e).overflowX)) && e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1)
        .map((e) => `${e.tagName}.${e.className}`.slice(0, 80)));
      if (wide.length) bad.push(`${i.label} at ${width}: ${wide.join(", ")}`);
      // boxes you type in, and the cells they sit in, each have their own room
      const crowded = await page.evaluate(() => {
        const out: string[] = [];
        const name = (e: Element) => e.getAttribute("aria-label") ?? e.querySelector("[aria-label]")?.getAttribute("aria-label") ?? e.tagName;
        const shown = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((e) => ({ e, r: e.getBoundingClientRect() })).filter((x) => x.r.width > 1 && x.r.height > 1);
        for (const { e, r } of shown('main input:not([type=checkbox]):not([type=file]), main select, main textarea, main [role=combobox]')) if (r.width < 56) out.push(`${name(e)} is ${Math.round(r.width)}px wide`);
        const boxes = shown("main td").flatMap(({ e, r }) => [{ e, r, row: e.parentElement }, ...[...e.querySelectorAll<HTMLElement>("input, [role=combobox], button")].map((c) => ({ e: c, r: c.getBoundingClientRect(), row: e.parentElement }))]);
        for (const [k, a] of boxes.entries()) for (const b of boxes.slice(k + 1)) {
          if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
          if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) out.push(`${name(a.e)} overlaps ${name(b.e)}`);
        }
        return out;
      });
      if (crowded.length) bad.push(`${i.label} at ${width}: ${crowded.slice(0, 3).join(", ")}`);
    }
  }
  expect(bad).toEqual([]);
});

test("PHONE-3 a journal entry can be filled in on a phone", async ({ page }) => {
  await page.goto("/accounting/journal-entries/new");
  const account = async (n: number, name: string) => {
    await page.getByRole("combobox", { name: `Line ${n} account` }).click();
    await page.keyboard.type(name);
    await page.getByRole("option", { name: new RegExp(name) }).first().click();
  };
  await account(1, "Utilities");
  await label(page, "Line 1 debit").fill("12.00");
  await account(2, "Owner investment");
  await expect(label(page, "Line 2 credit")).toHaveValue("12.00");
  await expect(page.getByText("Debits equal credits")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/journal-entries\/[0-9a-f-]{36}\?saved=1/);
});

test("OWN-1 paid with my own money, from the New menu: no bank account is touched, and the next one starts the same way", async ({ page }) => {
  const checking = async () => {
    await page.goto("/accounting/accounts");
    return page.getByRole("row", { name: /Checking/ }).first().innerText();
  };
  const before = await checking();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("link", { name: "Paid with my own money" }).click();
  const from = page.getByRole("combobox", { name: /Paid from/ });
  await expect(from.locator("option:checked")).toHaveText("My own money (Owner investment)");
  await expect(seen(page, "No business bank balance changes")).toBeVisible();
  await expect(page.getByText("Paid by check")).toHaveCount(0);
  await expectAccessible(page);
  const fill = async (amount: string) => {
    await page.getByRole("combobox", { name: "Category line 1" }).click();
    await page.keyboard.type("Utilities");
    await page.getByRole("option", { name: /Utilities/ }).first().click();
    await label(page, "Category line 1 amount").fill(amount);
  };
  await fill("61.10");
  await page.getByRole("button", { name: "Save and new" }).click();
  await page.waitForURL(/saved=/);
  await expect(from.locator("option:checked")).toHaveText("My own money (Owner investment)");
  await fill("62.20");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}/);
  await expect(page.getByText("Owner investment").first()).toBeVisible();
  expect(await checking()).toBe(before);
});

test("OWN-2 a saved expense put on the bank by mistake can be changed to my own money", async ({ page }) => {
  await page.goto("/expenses/expenses/new");
  await page.getByRole("combobox", { name: "Category line 1" }).click();
  await page.keyboard.type("Utilities");
  await page.getByRole("option", { name: /Utilities/ }).first().click();
  await label(page, "Category line 1 amount").fill("9.40");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}/);
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByRole("combobox", { name: /Paid from/ }).selectOption({ label: "My own money (Owner investment)" });
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/edit"));
  await expect(page.getByText("Owner investment").first()).toBeVisible();
});
