import type { Browser, Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, label, seen, freshEmail, signUpAndConfirm } from "./fixtures";

// /replica-test for M5: edge and negative cases for F02 (review a bank line), F03 (rules) and S07 (upload).
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NL = String.fromCharCode(10);
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
const daysAgo = (n: number) => mdy(new Date(Date.now() - n * 86400000));
/** visible text only: Next keeps the previous page in the DOM, hidden, for back navigation */
const txt = (page: Page, t: string | RegExp) => page.getByText(t, { exact: typeof t === "string" }).filter({ visible: true });
const accountSelect = (page: Page) => label(page, "Account").filter({ has: page.locator("option") });

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

let review = "/banking";
async function chooseFile(page: Page, account: string, name: string, body: string | Buffer, mimeType = "text/csv") {
  await page.goto("/banking/upload", { waitUntil: "networkidle" });
  await accountSelect(page).selectOption({ label: account });
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer: typeof body === "string" ? Buffer.from(body) : body });
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: /column holds|look right/ })).toBeFocused();
}
async function importIt(page: Page) {
  await page.getByRole("button", { name: /^Import \d+ lines?$/ }).click();
  await expect(page.getByRole("heading", { name: /imported|Nothing new/ })).toBeVisible();
  review = (await page.getByRole("link", { name: "Review transactions" }).getAttribute("href"))!;
}
async function upload(page: Page, account: string, rows: string[]) {
  await chooseFile(page, account, `s-${uniq()}.csv`, ["Date,Description,Amount", ...rows].join(NL));
  await importIt(page);
}
const openLine = async (page: Page, desc: string) => page.getByRole("button", { name: new RegExp(`^(Review|Add|Match|Exclude): ${esc(desc)},`) }).click();
/** open a line and file it as a new expense, even when another test left an open bill of the same amount to match */
async function openAsExpense(page: Page, desc: string) {
  await openLine(page, desc);
  await page.getByRole("group", { name: "How to file this line" }).getByRole("button", { name: /^Add as an? / }).click();
}

/** a fresh company, so closing dates and auto-add rules don't leak into the shared demo books */
async function freshBooks(browser: Browser, name: string) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await signUpAndConfirm(page, freshEmail("m5"));
  await label(page, "Business name").fill(name);
  await page.getByRole("button", { name: "Create my books" }).click();
  await page.waitForURL("/");
  return { ctx, page };
}

test.describe("F02 review a bank line", () => {
  test("F02-E1 two tabs file the same line: the second is refused and nothing is doubled", async ({ page, context }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},TWO TABS ${tag},-31.00`]);
    const other = await context.newPage();
    for (const p of [page, other]) {
      await p.goto(`${review}&q=${tag}`);
      await openLine(p, `TWO TABS ${tag}`);
      await pick(p, "Category 1", "Office supplies");
    }
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, "Expense added")).toBeVisible();
    await other.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(other, /already reviewed/)).toBeVisible();
    await page.goto(`${review}&tab=categorized&q=${tag}`);
    await expect(txt(page, `TWO TABS ${tag}`)).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Expense", exact: true })).toHaveCount(1);
  });

  test("F02-E2 a double click on Add records one expense", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},DOUBLE ${tag},-12.00`]);
    await page.goto(`${review}&q=${tag}`);
    await openAsExpense(page, `DOUBLE ${tag}`);
    await pick(page, "Category 1", "Office supplies");
    await page.getByRole("button", { name: "Add", exact: true }).dblclick();
    await expect(seen(page, "Expense added")).toBeVisible();
    await page.goto("/expenses?type=expense");
    await page.goto(`${review}&tab=categorized&q=${tag}`);
    await expect(txt(page, `DOUBLE ${tag}`)).toHaveCount(1);
    // the expense list shows it once
    const href = await page.getByRole("link", { name: "Expense", exact: true }).getAttribute("href");
    await page.goto("/expenses?type=expense");
    await expect(page.locator(`a[href="${href}"]`)).toHaveCount(1);
  });

  test("F02-E3 a transfer between your own accounts files both statements' lines", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Checking", [`${daysAgo(2)},XFER OUT ${tag},-275.00`]);
    const checking = review;
    await upload(page, "Savings", [`${daysAgo(1)},XFER IN ${tag},275.00`]);
    const savings = review;
    await page.goto(`${checking}&q=${tag}`);
    await expect(txt(page, "Transfer to Savings")).toBeVisible(); // suggested from the other statement
    await openLine(page, `XFER OUT ${tag}`);
    await expect(seen(page, /records a transfer to Savings/)).toBeVisible();
    await page.getByRole("button", { name: "Record transfer" }).click();
    await expect(seen(page, "Transfer recorded")).toBeVisible();
    await page.goto(`${savings}&tab=categorized&q=${tag}`);
    await expect(txt(page, `XFER IN ${tag}`)).toBeVisible();
    await expect(page.getByRole("link", { name: "Transfer", exact: true })).toBeVisible();
  });

  test("F02-E4 voiding the expense a line made sends the line back to For review", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},VOID ME ${tag},-44.00`]);
    await page.goto(`${review}&q=${tag}`);
    await openAsExpense(page, `VOID ME ${tag}`);
    await pick(page, "Category 1", "Office supplies");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, "Expense added")).toBeVisible();
    await page.goto(`${review}&tab=categorized&q=${tag}`);
    await page.getByRole("link", { name: "Expense", exact: true }).click();
    await page.getByRole("button", { name: /^More actions for/ }).click();
    await page.getByRole("menuitem", { name: "Void" }).click();
    await page.getByRole("button", { name: "Void it" }).click();
    await expect(seen(page, /Voided/)).toBeVisible();
    await page.goto(`${review}&q=${tag}`);
    await expect(page.getByRole("button", { name: new RegExp(`^(Review|Add): VOID ME ${tag}`) })).toBeVisible();
  });

  test("F02-E5 back and reload after filing: the line isn't offered again", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},BACKBTN ${tag},-9.00`]);
    await page.goto(`${review}&q=${tag}`);
    await openAsExpense(page, `BACKBTN ${tag}`);
    await pick(page, "Category 1", "Meals");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, "Expense added")).toBeVisible();
    await page.goto(`${review}&tab=categorized&q=${tag}`);
    await page.goBack();
    await page.reload();
    await expect(page.getByRole("button", { name: new RegExp(`BACKBTN ${tag}`) })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "No lines match" })).toBeVisible();
  });

  test("F02-E6 a 60-character unbroken description with emoji and accents fits a phone; axe", async ({ page }) => {
    const tag = uniq();
    const long = `CAFÉ☕ŽIŽEK${"X".repeat(44)}${tag}`.slice(0, 60);
    await upload(page, "Savings", [`${daysAgo(1)},"${long}",-3.50`]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, long)).toBeVisible();
    await openLine(page, long);
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });

  test("F02-E7 search finds a line by its amount however it's typed", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},AMOUNT SEARCH ${tag},-1234.50`]);
    for (const q of ["1234.50", "$1,234.50", "1234.5", "-1234.50"]) {
      await page.goto(`${review}&q=${encodeURIComponent(q)}`);
      await expect(txt(page, `AMOUNT SEARCH ${tag}`), `searching ${q}`).toBeVisible();
    }
  });

  test("F02-E8 accept suggestions in bulk: lines with nothing to accept are counted, not filed", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},RIDESHARE BULK ${tag},-8.00`, `${daysAgo(1)},MYSTERY ${tag},-2.00`]);
    await page.goto(`${review}&q=${tag}`);
    await page.getByRole("checkbox", { name: "Select all" }).check();
    await page.getByRole("button", { name: "Accept suggestions" }).click();
    await expect(seen(page, "1 line filed")).toBeVisible();
    await expect(seen(page, /1 had no suggestion/)).toBeVisible();
    await expect(txt(page, `MYSTERY ${tag}`)).toBeVisible();
  });

  test("F02-N1 a line in a closed period needs the closing password; a wrong one is refused", async ({ browser }) => {
    const { ctx, page } = await freshBooks(browser, "Closed Bank Co");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Edit Close the books" }).click();
    await label(page, "Books are").selectOption("closed");
    await label(page, "Closing date").fill("12/31/2025");
    await label(page, "Closing date").press("Tab");
    await label(page, "Closing password").fill("year-end-2025");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Books closed")).toBeVisible();
    await upload(page, "Checking", ["12/15/2025,OLD LINE,-20.00"]);
    await page.goto(review);
    await openAsExpense(page, "OLD LINE");
    await pick(page, "Category 1", "Office supplies");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(label(page, "Closing password")).toBeVisible();
    await label(page, "Closing password").fill("wrong");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, "That closing password isn't right")).toBeVisible();
    await label(page, "Closing password").fill("year-end-2025");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(seen(page, "Expense added")).toBeVisible();
    await ctx.close();
  });

  test("F02-N2 filing after the session ended goes to sign in, and the line still waits", async ({ page, context }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},EXPIRED ${tag},-7.00`]);
    await page.goto(`${review}&q=${tag}`);
    await openAsExpense(page, `EXPIRED ${tag}`);
    await pick(page, "Category 1", "Meals");
    const state = await context.storageState();
    await context.clearCookies();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.waitForURL(/sign-in/);
    await context.addCookies(state.cookies);
    await page.goto(`${review}&q=${tag}`);
    await expect(page.getByRole("button", { name: new RegExp(`^Review: EXPIRED ${tag}`) })).toBeVisible();
  });

  test("F02-N3 junk and foreign ids in the address are ignored", async ({ page }) => {
    for (const q of ["account=not-a-uuid", "account=00000000-0000-4000-8000-000000000000", "tab=deleted", "q=%27%3B--"]) {
      await page.goto(`/banking?${q}`);
      await expect(page.getByRole("heading", { name: "Banking" })).toBeVisible();
    }
    await page.goto("/banking/upload?account=00000000-0000-4000-8000-000000000000");
    await expect(accountSelect(page)).toHaveValue("");
    await page.goto("/banking/rules/not-a-uuid");
    await expect(seen(page, "This page could not be found")).toBeVisible();
  });
});

test.describe("S07 upload", () => {
  test("S07-E1 an OFX download imports without a column step, and the bank balance shows on the card", async ({ browser }) => {
    const { ctx, page } = await freshBooks(browser, "OFX Bank Co");
    const ofx = ["OFXHEADER:100", "<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>",
      "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261120<TRNAMT>-15.00<FITID>A1<NAME>PAPER SHOP",
      "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261121<TRNAMT>300.00<FITID>A2<NAME>CLIENT",
      "</BANKTRANLIST><LEDGERBAL><BALAMT>1285.00<DTASOF>20261121</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>"].join(NL);
    await chooseFile(page, "Checking", "checking.qfx", ofx, "application/octet-stream");
    await expect(page.getByRole("heading", { name: "Check these look right" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "lines to import" })).toContainText("the bank’s balance: $1,285.00");
    await importIt(page);
    await page.goto(review);
    await expect(page.getByRole("link", { name: /Checking/ })).toContainText("$1,285.00");
    // the same download again: nothing new
    await chooseFile(page, "Checking", "checking again.qfx", ofx, "application/octet-stream");
    await importIt(page);
    await expect(page.getByRole("heading", { name: "Nothing new in that file" })).toBeVisible();
    await ctx.close();
  });

  test("S07-E2 a card file listing charges as positive is flipped for you", async ({ page }) => {
    const tag = uniq();
    await chooseFile(page, "Business credit card (card)", `card ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(2)},CARD BUY ${tag},25.00`, `${daysAgo(1)},CARD BUY2 ${tag},10.00`, `${daysAgo(1)},PAYMENT THANK YOU ${tag},-35.00`].join(NL));
    await expect(page.getByRole("checkbox", { name: /Money out is shown as positive/ })).toBeChecked();
    await expect(page.getByRole("row", { name: new RegExp(`CARD BUY ${tag}`) }).getByRole("cell").nth(2)).toHaveText("$25.00");
  });

  test("S07-E3 a European file: semicolons, day/month/year, comma cents, byte-order mark", async ({ page }) => {
    const tag = uniq();
    const body = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(["Datum;Omschrijving;Bedrag", `25/11/2026;BAKKERIJ ${tag};-1.234,56`, `26/11/2026;REFUND ${tag};12,00`].join(NL))]);
    await chooseFile(page, "Savings", `eu ${tag}.csv`, body);
    await expect(page.getByLabel("Date format", { exact: true })).toHaveValue("DMY");
    await expect(page.getByRole("checkbox", { name: /comma for cents/ })).toBeChecked();
    await expect(page.getByRole("row", { name: new RegExp(`BAKKERIJ ${tag}`) })).toContainText("11/25/2026");
    await expect(page.getByRole("row", { name: new RegExp(`BAKKERIJ ${tag}`) })).toContainText("$1,234.56");
  });

  test("S07-E4 a double click on Import brings the lines in once", async ({ page }) => {
    const tag = uniq();
    await chooseFile(page, "Savings", `dbl ${tag}.csv`, ["Date,Description,Amount", `${daysAgo(1)},DBL IMPORT ${tag},-4.00`].join(NL));
    await page.getByRole("button", { name: "Import 1 line" }).dblclick();
    await expect(page.getByRole("heading", { name: /imported|Nothing new/ })).toBeVisible();
    review = (await page.getByRole("link", { name: "Review transactions" }).getAttribute("href"))!;
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, `DBL IMPORT ${tag}`)).toHaveCount(1);
  });

  test("S07-E5 Back keeps the account; a file over 3 MB or an empty one is refused before upload", async ({ page }) => {
    await page.goto("/banking/upload", { waitUntil: "networkidle" });
    await accountSelect(page).selectOption({ label: "Savings" });
    const input = page.locator('input[type="file"]');
    await input.setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(3 * 1024 * 1024 + 10, 65) });
    await expect(seen(page, /larger than|too large|3 MB/)).toBeVisible();
    await input.setInputFiles({ name: "empty.csv", mimeType: "text/csv", buffer: Buffer.from("  ") });
    await expect(seen(page, "That file is empty")).toBeVisible();
    await input.setInputFiles({ name: "ok.csv", mimeType: "text/csv", buffer: Buffer.from(["Date,Description,Amount", `${daysAgo(1)},X,-1.00`].join(NL)) });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(accountSelect(page)).toHaveValue(/[0-9a-f-]{36}/);
  });
});

test.describe("F03 rules", () => {
  test("F03-E1 two rules fit: the higher one wins, and moving it changes the suggestion", async ({ browser }) => {
    const { ctx, page } = await freshBooks(browser, "Two Rules Co");
    const rule = async (name: string, word: string, category: string) => {
      await page.goto("/banking/rules/new");
      await label(page, "Rule name").fill(name);
      await label(page, "Condition 1: value").fill(word);
      await pick(page, "Category 1", category);
      await page.getByRole("button", { name: "Create rule" }).click();
      await page.waitForURL(/\/banking\/rules\?saved=/);
    };
    await rule("Coffee", "coffee", "Meals");
    await rule("Bean supplier", "beans", "Office supplies");
    await upload(page, "Checking", [`${daysAgo(1)},COFFEE BEANS WHOLESALE,-60.00`]);
    await page.goto(review);
    await expect(txt(page, "Meals (rule: Coffee)")).toBeVisible();
    await page.goto("/banking/rules");
    await page.getByRole("button", { name: "Actions for Bean supplier" }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect(seen(page, "Bean supplier moved up")).toBeVisible();
    // the order changed; re-saving any rule re-runs suggestions on waiting lines
    await page.getByRole("link", { name: "Bean supplier" }).click();
    await page.getByRole("button", { name: "Save rule" }).click();
    await page.waitForURL(/\/banking\/rules\?saved=/);
    await page.goto(review);
    await expect(txt(page, "Office supplies (rule: Bean supplier)")).toBeVisible();
    await ctx.close();
  });

  test("F03-E2 an auto-add rule files new lines on upload, and says so", async ({ browser }) => {
    const { ctx, page } = await freshBooks(browser, "Auto Rule Co");
    await page.goto("/banking/rules/new");
    await label(page, "Rule name").fill("Phone bill");
    await label(page, "Condition 1: value").fill("telco");
    await pick(page, "Category 1", "Utilities");
    await page.getByRole("checkbox", { name: /automatically, without review/ }).check();
    await page.getByRole("button", { name: "Create rule" }).click();
    await page.waitForURL(/\/banking\/rules\?saved=/);
    await upload(page, "Checking", [`${daysAgo(3)},TELCO MOBILE ÜBER,-80.00`, `${daysAgo(2)},SOMETHING ELSE,-5.00`]);
    await expect(seen(page, /1 was added to your books by rules/)).toBeVisible();
    await expect(seen(page, /1 is waiting for you to review/)).toBeVisible();
    await page.goto(`${review}&tab=categorized`);
    await expect(txt(page, /rule: Phone bill/)).toBeVisible();
    await ctx.close();
  });

  test("F03-E3 accented rule text matches accented statement text; turning a rule off drops its suggestion", async ({ page }) => {
    const tag = uniq();
    await page.goto("/banking/rules/new");
    await label(page, "Rule name").fill(`Café ${tag}`);
    await label(page, "Condition 1: value").fill(`café ${tag}`);
    await pick(page, "Category 1", "Meals");
    await page.getByRole("button", { name: "Create rule" }).click();
    await page.waitForURL(/\/banking\/rules\?saved=/);
    await upload(page, "Savings", [`${daysAgo(1)},CAFÉ ${tag} CENTRAL,-4.20`]);
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, `Meals (rule: Café ${tag})`)).toBeVisible();
    await page.goto("/banking/rules");
    await page.getByRole("button", { name: `Actions for Café ${tag}` }).click();
    await page.getByRole("menuitem", { name: "Turn off" }).click();
    await expect(seen(page, `Café ${tag} is off`)).toBeVisible();
    await page.goto(`${review}&q=${tag}`);
    await expect(txt(page, /rule: Café/)).toHaveCount(0);
  });

  test("F03-H1 make a rule from a line: the form starts with its words and direction", async ({ page }) => {
    const tag = uniq();
    await upload(page, "Savings", [`${daysAgo(1)},GYMCLUB ${tag} MEMBERSHIP,-29.00`]);
    await page.goto(`${review}&q=${tag}`);
    await openLine(page, `GYMCLUB ${tag} MEMBERSHIP`);
    await page.getByRole("link", { name: "Make a rule" }).click();
    await expect(label(page, "Condition 1: value")).toHaveValue(`GYMCLUB ${tag} MEMBERSHIP`);
    await expect(page.getByRole("combobox", { name: "Money", exact: true })).toHaveValue("out");
  });

  test("F03-N1 a rule that's half filled in is refused field by field", async ({ page }) => {
    await page.goto("/banking/rules/new");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(seen(page, "Choose a category")).toBeVisible();
    await pick(page, "Category 1", "Meals");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(seen(page, "Name the rule")).toBeVisible();
    await label(page, "Rule name").fill("Half");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(seen(page, "Enter a value")).toBeVisible();
    await label(page, "Condition 1: field").selectOption("amount");
    await label(page, "Condition 1: value").fill("abc");
    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(seen(page, "Enter an amount like 25.00")).toBeVisible();
    await page.getByRole("button", { name: "Create rule" }).dblclick(); // still invalid: no rule appears
    await page.goto("/banking/rules");
    await expect(page.getByRole("link", { name: "Half", exact: true })).toHaveCount(0);
  });
});
