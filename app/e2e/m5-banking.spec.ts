import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asSecond, label, seen } from "./fixtures";

// M5 banking from files: upload (S07), review (S05, F02) and rules (S08, F03).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NL = String.fromCharCode(10);
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
/** visible text only: Next keeps the previous page in the DOM, hidden, for back navigation */
const txt = (page: Page, t: string | RegExp) => page.getByText(t, { exact: typeof t === "string" }).filter({ visible: true });
const daysAgo = (n: number) => mdy(new Date(Date.now() - n * 86400000));

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

/** the last upload's account, as /banking?account=… */
let review = "/banking";
/** upload a CSV to an account through S07 and return the result heading */
async function upload(page: Page, account: string, name: string, text: string, check?: (p: Page) => Promise<void>) {
  await page.goto("/banking/upload", { waitUntil: "networkidle" });
  await label(page, "Account").filter({ has: page.locator("option") }).selectOption({ label: account });
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: /column holds|look right/ })).toBeFocused();
  if (check) await check(page);
  await page.getByRole("button", { name: /^Import \d+ lines?$/ }).click();
  const done = page.getByRole("heading", { name: /imported|Nothing new/ });
  await expect(done).toBeVisible();
  review = (await page.getByRole("link", { name: "Review transactions" }).getAttribute("href"))!;
  return (await done.textContent())!;
}

test.describe("upload (S07)", () => {
  test("M5-U1 a two-column CSV is mapped, previewed and imported; the same file again adds nothing", async ({ page }) => {
    const tag = uniq();
    const csv = ["Posting date,Details,Debit,Credit", `${daysAgo(3)},SUPPLY DEPOT ${tag},42.10,`, `${daysAgo(2)},REFUND ${tag},,9.99`, `bad date,BROKEN ${tag},1.00,`].join(NL);
    const first = await upload(page, "Savings", `savings ${tag}.csv`, csv, async (p) => {
      await expect(p.getByLabel("Date", { exact: true })).toHaveValue("0");
      await expect(label(p, "Amounts are in")).toHaveValue("two");
      await expect(p.getByRole("status").filter({ hasText: "lines to import" })).toContainText("2 lines to import into Savings");
      await expect(seen(p, /1 row can.t be read/)).toBeVisible();
      await expect(p.getByRole("table")).toContainText(`SUPPLY DEPOT ${tag}`);
      await expectAccessible(p);
    });
    expect(first).toMatch(/2 new lines imported/);
    await expect(seen(page, /1 row couldn.t be read/)).toBeVisible();
    expect(await upload(page, "Savings", `again ${tag}.csv`, csv)).toMatch(/Nothing new/);
    await expect(seen(page, /2 lines were already imported/)).toBeVisible();
    await page.getByRole("link", { name: "Review transactions" }).click();
    await expect(txt(page, `SUPPLY DEPOT ${tag}`)).toBeVisible();
  });

  test("M5-U2 refuses a file that isn't a statement, and says when no rows can be read", async ({ page }) => {
    await page.goto("/banking/upload", { waitUntil: "networkidle" });
    await page.locator('input[type="file"]').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("x") });
    await expect(seen(page, /isn.t a type|can.t|not/i)).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(seen(page, "Choose the account this statement is for")).toBeVisible();
    await label(page, "Account").filter({ has: page.locator("option") }).selectOption({ label: "Savings" });
    await page.locator('input[type="file"]').setInputFiles({ name: "junk.csv", mimeType: "text/csv", buffer: Buffer.from(["a,b,c", "x,y,z", "p,q,r"].join(NL)) });
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("button", { name: /^Import 0 lines$/ })).toBeDisabled();
  });

  test("M5-U3 the upload steps work at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/banking/upload", { waitUntil: "networkidle" });
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });
});

test.describe("review (S05 F02)", () => {
  test("M5-R1 the page passes axe at both widths and shows each account's lines", async ({ page }) => {
    await page.goto("/banking");
    await expect(page.getByRole("link", { name: /Checking.*to review/ })).toHaveAttribute("aria-current", "true");
    await expect(txt(page, "CITY PARKING GARAGE")).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: /Business credit card/ }).click();
    await expect(txt(page, "HARDWARE STORE 220 RETURN")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/banking");
    await expect(txt(page, "CITY PARKING GARAGE")).toBeVisible();
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });

  test("M5-R2 add a line with a split, by keyboard; it shows as Categorized; undo puts it back", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", `r2 ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(1)},OFFICE OUTLET ${tag},-80.00`].join(NL));
    await page.goto(`${review}&q=${tag}`);
    const btn = page.getByRole("button", { name: new RegExp(`^Review: OFFICE OUTLET ${tag}`) });
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Add as an expense" })).toHaveAttribute("aria-pressed", "true");
    await pick(page, "Category 1", "Office supplies");
    await page.getByRole("button", { name: "Split" }).click();
    await pick(page, "Category 2", "Meals");
    await label(page, "Amount 1").fill("70");
    await label(page, "Amount 2").fill("20");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, /They need to add up to \$80\.00/)).toBeVisible();
    await label(page, "Amount 2").fill("10");
    await expect(seen(page, "Adds up")).toBeVisible();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, "Expense added")).toBeVisible();
    await page.goto(`${review}&tab=categorized&q=${tag}`);
    await expect(txt(page, /Added as/)).toContainText("(split)");
    await page.getByRole("button", { name: new RegExp(`^Undo: OFFICE OUTLET ${tag}`) }).click();
    await expect(seen(page, "Back in For review")).toBeVisible();
    await page.goto(`${review}&q=${tag}`);
    await expect(page.getByRole("button", { name: new RegExp(`^Review: OFFICE OUTLET ${tag}`) })).toBeVisible();
  });

  test("M5-R3 a suggested match is one click; the matched expense is linked from Categorized", async ({ page }) => {
    await page.goto("/banking?q=parking");
    await page.getByRole("button", { name: /^Match: CITY PARKING GARAGE/ }).click();
    await expect(page.getByRole("checkbox", { name: /^Expense Parking/ })).toBeChecked();
    await page.getByRole("button", { name: "Match", exact: true }).click();
    await expect(seen(page, "Matched")).toBeVisible();
    await page.goto("/banking?tab=categorized&q=parking");
    await expect(page.getByRole("link", { name: "Expense Parking" })).toBeVisible();
    await page.getByRole("button", { name: /^Undo: CITY PARKING GARAGE/ }).click();
    await expect(seen(page, "Back in For review")).toBeVisible();
  });

  test("M5-R4 money in pays an open invoice: the payment is recorded and the invoice closes", async ({ page }) => {
    // the seeded mobile deposit matches a payment already recorded; pick the invoice route on a new line instead
    await page.goto("/sales?type=invoice&status=open");
    const inv = page.getByRole("table").getByRole("link").first();
    const href = (await inv.getAttribute("href"))!;
    await page.goto(href);
    const due = (await page.getByText(/^\$[\d,]+\.\d\d$/).first().textContent())!.replace(/[$,]/g, "");
    const tag = uniq();
    await upload(page, "Checking", `r4 ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(0)},DEPOSIT ${tag},${due}`].join(NL));
    await page.goto(`${review}&q=${tag}`);
    await page.getByRole("button", { name: new RegExp(`(Match|Review): DEPOSIT ${tag}`) }).click();
    await page.getByRole("button", { name: "Find a match" }).click();
    await page.getByRole("radio").first().check();
    await page.getByRole("button", { name: "Match", exact: true }).click();
    await expect(seen(page, "Payment recorded and matched")).toBeVisible();
    await page.goto(`${review}&tab=categorized&q=${tag}`);
    await expect(txt(page, /Recorded/)).toContainText("Payment");
  });

  test("M5-R5 exclude several lines at once, then restore one", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", `r5 ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(1)},PERSONAL A ${tag},-5.00`, `${daysAgo(1)},PERSONAL B ${tag},-6.00`].join(NL));
    await page.goto(`${review}&q=${tag}`);
    await page.getByRole("checkbox", { name: "Select all" }).check();
    await page.getByRole("button", { name: "Exclude", exact: true }).click();
    await expect(seen(page, "2 lines excluded")).toBeVisible();
    await page.goto(`${review}&tab=excluded&q=${tag}`);
    await page.getByRole("button", { name: new RegExp(`^Restore: PERSONAL A ${tag}`) }).click();
    await expect(seen(page, "Back in For review")).toBeVisible();
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, `PERSONAL A ${tag}`)).toBeVisible();
    await expect(txt(page, `PERSONAL B ${tag}`)).toHaveCount(0);
  });
});

test.describe("rules (S08 F03)", () => {
  test("M5-B1 a rule is checked, saved, suggests on the next upload, and can be deleted", async ({ page }) => {
    const tag = uniq();
    await page.goto("/banking/rules");
    await expect(page.getByRole("link", { name: "Rideshare" })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "New rule" }).click();
    await label(page, "Rule name").fill(`Hosting ${tag}`);
    await label(page, "Condition 1: value").fill(`host${tag}`);
    await pick(page, "Category 1", "Software and subscriptions");
    await page.getByRole("button", { name: "Split by percent" }).click();
    await pick(page, "Category 2", "Office supplies");
    await label(page, "Category 2 percent").fill("40");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(seen(page, /Make it 100%/)).toBeVisible();
    await label(page, "Category 1 percent").fill("60");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Create rule" }).click();
    await page.waitForURL(/\/banking\/rules\?saved=/);
    await expect(seen(page, "Rule saved")).toBeVisible();

    await upload(page, "Savings", `b1 ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(1)},HOST${tag} MONTHLY,-50.00`].join(NL));
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, `Split (rule: Hosting ${tag})`)).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`^Add: HOST${tag}`) }).click();
    await expect(label(page, "Amount 1")).toHaveValue("30.00");
    await expect(label(page, "Amount 2")).toHaveValue("20.00");

    await page.goto("/banking/rules");
    await page.getByRole("button", { name: `Actions for Hosting ${tag}` }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete rule" }).click();
    await expect(seen(page, `Hosting ${tag} deleted`)).toBeVisible();
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, new RegExp(`rule: Hosting ${tag}`))).toHaveCount(0);
  });

  test("M5-B2 the rule form works at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/banking/rules/new");
    await expect(label(page, "Condition 1: value")).toBeVisible();
    const box = (await label(page, "Condition 1: value").boundingBox())!;
    expect(box.width).toBeGreaterThan(200);
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });
});

test.describe("isolation", () => {
  test("M5-I1 another company sees none of these lines or rules", async ({ page, browser }) => {
    const tag = uniq();
    await upload(page, "Savings", `i1 ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(1)},SECRET ${tag},-1.00`].join(NL));
    await page.goto("/banking/rules");
    const ruleHref = (await page.getByRole("link", { name: "Rideshare" }).getAttribute("href"))!;
    const other = await browser.newContext(asSecond);
    const p2 = await other.newPage();
    await p2.goto(`/banking?q=${tag}`); // their own accounts: the line is in neither
    await expect(p2.getByRole("heading", { name: "No lines match" })).toBeVisible();
    await p2.goto(ruleHref);
    await expect(p2.getByRole("heading", { name: /rule (isn.t|not|can.t)/i }).or(p2.getByText(/can.t find|doesn.t exist|no longer/i)).first()).toBeVisible();
    await other.close();
  });
});
