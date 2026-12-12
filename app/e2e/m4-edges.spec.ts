import type { Page } from "@playwright/test";
import { test, expect, expectAccessible, expectNoSideScroll, asDemo, asSecond, label, seen, signUpAndConfirm, freshEmail, fileInput } from "./fixtures";

// /replica-test for M4: F08 (enter a bill and pay it), F09 (expense with a receipt, desktop part),
// S28-S33 and S52 edges. Case IDs match replica/test-plan.md.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ID = /([0-9a-f-]{36})/;

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function newVendor(page: Page, name: string) {
  await page.goto("/expenses/vendors/new");
  await label(page, /Display name/).fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/expenses\/vendors\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

async function newBill(page: Page, vendorId: string, no: string, amount: string, date?: string) {
  await page.goto(`/expenses/bills/new?vendor=${vendorId}`);
  if (date) { await label(page, "Bill date").fill(date); await label(page, "Bill date").press("Tab"); }
  await label(page, "Bill no.").fill(no);
  await pick(page, "Category line 1", "Office supplies");
  await label(page, "Category line 1 amount").fill(amount);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}\?saved=1/);
  return page.url().match(ID)![1];
}

const payInput = (page: Page, no: string) => label(page, new RegExp(`^Payment for .*bill ${esc(no)},`));
const tick = (page: Page, no: string) => page.getByRole("checkbox", { name: new RegExp(`bill ${esc(no)},`) });

async function voidIt(page: Page) {
  await page.getByRole("button", { name: /More actions for/ }).click();
  await page.getByRole("menuitem", { name: "Void" }).click();
  await page.getByRole("button", { name: "Void it" }).click();
}

test.describe("F08 enter a bill and pay it", () => {
  test("F08-E1 a part payment leaves the bill partly paid with the rest owing", async ({ page }) => {
    const v = await newVendor(page, `Part ${uniq()}`);
    const no = `P-${uniq()}`;
    const bill = await newBill(page, v, no, "300.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await payInput(page, no).fill("120");
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\/[0-9a-f-]{36}\?saved=1/);
    await page.goto(`/expenses/bills/${bill}`);
    await expect(seen(page, "Partly paid")).toBeVisible();
    await expect(seen(page, "$180.00")).toBeVisible();
  });

  test("F08-E2 two vendors at once: one payment each, check numbers in sequence", async ({ page }) => {
    const a = await newVendor(page, `Seq A ${uniq()}`);
    const b = await newVendor(page, `Seq B ${uniq()}`);
    const na = `SA-${uniq()}`, nb = `SB-${uniq()}`;
    await newBill(page, a, na, "10.00");
    await newBill(page, b, nb, "20.00");
    await page.goto("/expenses/pay-bills");
    await tick(page, na).check();
    await tick(page, nb).check();
    const start = String(700000 + Math.floor(Math.random() * 999) * 100 + Math.floor(Math.random() * 99)); // never ends in 99: the next number shares its first four digits
    await label(page, "First check no.").fill(start);
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/\/expenses\?type=bill_payment&paid=2/);
    await expect(seen(page, "2 bill payments saved")).toBeVisible();
    await page.goto(`/expenses?type=bill_payment&q=${start.slice(0, 4)}`);
    await expect(page.getByRole("cell", { name: start, exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: String(Number(start) + 1), exact: true })).toBeVisible();
  });

  test("F08-E3 two tabs pay the same bill in full: the second is refused", async ({ page, context }) => {
    const v = await newVendor(page, `Race ${uniq()}`);
    const no = `R-${uniq()}`;
    const bill = await newBill(page, v, no, "50.00");
    const tab2 = await context.newPage();
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await tab2.goto(`/expenses/pay-bills?vendor=${v}`);
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\//);
    await tab2.getByRole("button", { name: "Save payments" }).click();
    await expect(seen(tab2, "Nothing was paid")).toBeVisible();
    await page.goto(`/expenses/vendors/${v}`);
    await expect(page.getByRole("link", { name: /^Bill payment/ })).toHaveCount(1);
    await page.goto(`/expenses/bills/${bill}`);
    await expect(seen(page, "Paid")).toBeVisible();
  });

  test("F08-E4 double click Save payments: one payment", async ({ page }) => {
    const v = await newVendor(page, `Dbl ${uniq()}`);
    await newBill(page, v, `D-${uniq()}`, "15.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await page.getByRole("button", { name: "Save payments" }).dblclick();
    await page.waitForURL(/bill-payments\//);
    await page.goto(`/expenses/vendors/${v}`);
    await expect(page.getByRole("link", { name: /^Bill payment/ })).toHaveCount(1);
  });

  test("F08-E5 pay from a credit card: no check number, the bill is paid", async ({ page }) => {
    const v = await newVendor(page, `Card ${uniq()}`);
    const bill = await newBill(page, v, `C-${uniq()}`, "42.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await label(page, "Pay from").selectOption({ label: "Business credit card (card)" });
    await expect(label(page, "First check no.")).toHaveCount(0);
    await expect(seen(page, "More than the balance")).toHaveCount(0);
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\//);
    await expect(seen(page, "Business credit card")).toBeVisible();
    await page.goto(`/expenses/bills/${bill}`);
    await expect(seen(page, "Paid")).toBeVisible();
  });

  test("F08-E6 back and reload after paying: the bill isn't offered again", async ({ page }) => {
    const v = await newVendor(page, `Back ${uniq()}`);
    const no = `K-${uniq()}`;
    await newBill(page, v, no, "12.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\//);
    await page.goBack();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Pay bills" })).toBeVisible();
    await expect(tick(page, no)).toHaveCount(0);
  });

  test("F08-E7 void a bill payment: the bill owes the full amount again", async ({ page }) => {
    const v = await newVendor(page, `VoidPay ${uniq()}`);
    const bill = await newBill(page, v, `VP-${uniq()}`, "64.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\//);
    await voidIt(page);
    await expect(seen(page, / is void$/)).toBeVisible();
    await page.goto(`/expenses/bills/${bill}`);
    await expect(seen(page, "Open")).toBeVisible();
    await expect(page.getByRole("link", { name: "Pay this bill" })).toBeVisible();
  });

  test("F08-E8 a 60-character name with no spaces fits a phone on the vendor, bill and pay pages", async ({ page }) => {
    const name = `Ünbrøkenvendornamewithoutanyspacesatall${uniq()}🧾`.padEnd(58, "x");
    const v = await newVendor(page, name);
    const no = `L-${uniq()}`;
    const bill = await newBill(page, v, no, "1.00");
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [`/expenses/vendors/${v}`, `/expenses/bills/${bill}`, `/expenses/pay-bills?vendor=${v}`, "/expenses/vendors", "/expenses"]) {
      await page.goto(url);
      await expect(page.locator("main")).toBeVisible();
      await expectNoSideScroll(page);
    }
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await expectAccessible(page);
  });

  test("F08-E9 keyboard only: enter a bill", async ({ page }) => {
    const name = `Keys ${uniq()}`;
    await newVendor(page, name);
    await page.goto("/expenses/bills/new");
    await page.getByRole("combobox", { name: "Vendor" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[cmdk-input]")).toBeFocused(); // a person reads the list before typing
    await page.keyboard.type(name);
    // wait for the list to filter down to it, as a person would see before pressing Enter
    await expect(page.getByRole("option", { name: new RegExp(`^${name}`) }).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Vendor" })).toContainText(name);
    // the vendor list has closed (otherwise its search box is still the one on screen)
    await expect(page.getByRole("combobox", { name: "Vendor" })).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("[cmdk-input]")).toHaveCount(0);
    await page.getByRole("combobox", { name: "Category line 1" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[cmdk-input]")).toBeFocused();
    await page.keyboard.type("Office supplies");
    await expect(page.getByRole("option", { name: /Office supplies/ }).first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Category line 1" })).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("combobox", { name: "Category line 1" })).toBeFocused();
    await page.keyboard.press("Tab"); // description
    await page.keyboard.press("Tab"); // amount
    await expect(label(page, "Category line 1 amount")).toBeFocused();
    await page.keyboard.type("9.50");
    await page.getByRole("button", { name: "Save", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}\?saved=1/);
    await expect(seen(page, "$9.50").first()).toBeVisible();
  });

  test("F08-N1 a bill with a payment can't be voided until the payment is", async ({ page }) => {
    const v = await newVendor(page, `Block ${uniq()}`);
    const bill = await newBill(page, v, `BL-${uniq()}`, "30.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await payInput(page, (await page.getByRole("checkbox", { name: /bill BL-/ }).getAttribute("aria-label"))!.match(/bill (BL-\S+),/)![1]).fill("10");
    await page.getByRole("button", { name: "Save payments" }).click();
    await page.waitForURL(/bill-payments\//);
    await page.goto(`/expenses/bills/${bill}`);
    await voidIt(page);
    await expect(seen(page, /Void or delete them first/)).toBeVisible();
    await page.reload();
    await expect(seen(page, "Partly paid")).toBeVisible();
  });

  test("F08-N2 a payment dated before the bill is refused", async ({ page }) => {
    const v = await newVendor(page, `Early ${uniq()}`);
    const no = `E-${uniq()}`;
    await newBill(page, v, no, "25.00");
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await label(page, "Payment date").fill("01/02/2020");
    await label(page, "Payment date").press("Tab");
    await page.getByRole("button", { name: "Save payments" }).click();
    await expect(seen(page, /can.t be before the bills it pays/)).toBeVisible();
    await expect(label(page, "Payment date")).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/pay-bills/);
  });

  test("F08-N3 paying a bill voided in another tab is refused", async ({ page, context }) => {
    const v = await newVendor(page, `VoidRace ${uniq()}`);
    const bill = await newBill(page, v, `VR-${uniq()}`, "18.00");
    const tab2 = await context.newPage();
    await tab2.goto(`/expenses/pay-bills?vendor=${v}`);
    await page.goto(`/expenses/bills/${bill}`);
    await voidIt(page);
    await expect(seen(page, / is void$/)).toBeVisible();
    await tab2.getByRole("button", { name: "Save payments" }).click();
    await expect(seen(tab2, "Nothing was paid")).toBeVisible();
    await page.goto(`/expenses/vendors/${v}`);
    await expect(page.getByRole("link", { name: /^Bill payment/ })).toHaveCount(0);
  });

  test("F08-N4 junk and wrong-type ids: ignored or not found", async ({ page }) => {
    await page.goto("/expenses/pay-bills?vendor=not-a-uuid");
    await expect(page.getByRole("heading", { name: "Pay bills" })).toBeVisible();
    await page.goto("/expenses/bills/new?vendor=00000000-0000-0000-0000-000000000000");
    await expect(page.getByRole("combobox", { name: "Vendor" })).toContainText("Choose a vendor");
    await page.goto("/expenses?type=bill_payment");
    const payHref = await page.getByRole("table").getByRole("link").first().getAttribute("href");
    await page.goto(payHref!.replace("bill-payments", "bills"));
    await expect(seen(page, /could not be found|couldn.t find/i)).toBeVisible();
    await page.goto("/expenses/vendors/00000000-0000-0000-0000-000000000000");
    await expect(seen(page, /could not be found|couldn.t find/i)).toBeVisible();
    await page.goto("/expenses?type=nonsense&status=evil&from=2026-13-45");
    await expect(page.getByRole("heading", { name: "Expenses" })).toBeVisible();
  });

  test("F08-E10 a credit voided in another tab isn't used when paying", async ({ page, context }) => {
    const v = await newVendor(page, `CrRace ${uniq()}`);
    const no = `CR-${uniq()}`;
    await newBill(page, v, no, "100.00");
    await page.goto(`/expenses/vendor-credits/new?vendor=${v}`);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("40.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/vendor-credits\/[0-9a-f-]{36}/);
    const tab2 = await context.newPage();
    await tab2.goto(`/expenses/pay-bills?vendor=${v}`);
    await expect(payInput(tab2, no)).toHaveValue("60.00");
    await voidIt(page);
    await expect(seen(page, / is void$/)).toBeVisible();
    await tab2.getByRole("button", { name: "Save payments" }).click();
    // either refused, or paid without the credit; never a credit that no longer exists
    await expect(seen(tab2, /Nothing was paid|saved/)).toBeVisible();
    await page.goto(`/expenses/vendors/${v}`);
    await expect(page.getByRole("link", { name: /^Bill payment/ })).toHaveCount(0);
  });
});

test.describe("F08 credits in Pay bills", () => {
  test("F08-E11 typing the full bill amount when a credit applies explains the credit", async ({ page }) => {
    const v = await newVendor(page, `CrMsg ${uniq()}`);
    const no = `CM-${uniq()}`;
    await newBill(page, v, no, "100.00");
    await page.goto(`/expenses/vendor-credits/new?vendor=${v}`);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("30.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/vendor-credits\/[0-9a-f-]{36}/);
    await page.goto(`/expenses/pay-bills?vendor=${v}`);
    await payInput(page, no).fill("100.00");
    await page.getByRole("button", { name: "Save payments" }).click();
    await expect(seen(page, /\$30\.00 of credit/)).toBeVisible();
    await expect(seen(page, /at most \$70\.00/)).toBeVisible();
  });
});

test.describe("F13 closed period with purchases", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("F08-N5 a bill dated in a closed period needs the closing password", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("m4close"));
    await label(page, "Business name").fill("Closed Purchases Co");
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL("/");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Edit Close the books" }).click();
    await label(page, "Books are").selectOption("closed");
    await label(page, "Closing date").fill("12/31/2025");
    await label(page, "Closing date").press("Tab");
    await label(page, "Closing password").fill("year-end-2025");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Books closed")).toBeVisible();
    const v = await newVendor(page, "Closed Vendor");
    await page.goto(`/expenses/bills/new?vendor=${v}`);
    await label(page, "Bill date").fill("06/30/2025");
    await label(page, "Bill date").press("Tab");
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("5.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(label(page, "Closing password")).toBeVisible();
    await label(page, "Closing password").fill("wrong");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "That closing password isn't right")).toBeVisible();
    await label(page, "Closing password").fill("year-end-2025");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/bills\/[0-9a-f-]{36}\?saved=1/);
  });
});

test.describe("S32 expenses and S28 vendors", () => {
  test("S32-E1 a check can't come from a card; the option is only offered for bank accounts", async ({ page }) => {
    await page.goto("/expenses/expenses/new");
    await label(page, "Paid from").selectOption({ label: "Checking" });
    await expect(page.getByRole("checkbox", { name: "Paid by check" })).toBeVisible();
    await label(page, "Paid from").selectOption({ label: "Business credit card (card)" });
    await expect(page.getByRole("checkbox", { name: "Paid by check" })).toHaveCount(0);
  });

  test("S32-N1 an expense of zero, or with no category, is refused", async ({ page }) => {
    await page.goto("/expenses/expenses/new");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/expenses\/new/);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("0");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/expenses\/new/);
    await expect(seen(page, /more than zero|at least one line|amount/i)).toBeVisible();
  });

  test("S32-E2 add a payee with emoji and accents from inside the form", async ({ page }) => {
    const name = `Café Ñandú ☕ ${uniq()}`;
    await page.goto("/expenses/expenses/new");
    await page.getByRole("combobox", { name: "Payee" }).click();
    await page.keyboard.type(name);
    await page.getByRole("option", { name: /Add vendor/ }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByLabel("Display name")).toHaveValue(name);
    await dlg.getByRole("button", { name: /Save|Add/ }).click();
    await expect(page.getByRole("combobox", { name: "Payee" })).toContainText(name);
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("3.20");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("link", { name })).toBeVisible();
  });

  test("S28-N1 a vendor can't take a customer's display name", async ({ page }) => {
    await page.goto("/expenses/vendors/new");
    await label(page, /Display name/).fill("Harbor Dental");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(seen(page, /already/)).toBeVisible();
    await expect(page).toHaveURL(/vendors\/new/);
  });

  test("S28-E1 an inactive vendor leaves the list and the pickers, and comes back", async ({ page }) => {
    const name = `Sleepy ${uniq()}`;
    const v = await newVendor(page, name);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Make inactive" }).click();
    await expect(seen(page, "This vendor is inactive")).toBeVisible();
    await page.goto(`/expenses/vendors?q=${encodeURIComponent(name)}`);
    await expect(seen(page, /No vendors match/)).toBeVisible();
    await page.goto(`/expenses/bills/new?vendor=${v}`);
    await expect(page.getByRole("combobox", { name: "Vendor" })).toContainText("Choose a vendor");
    await page.goto(`/expenses/vendors?inactive=1&q=${encodeURIComponent(name)}`);
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    await page.goto(`/expenses/vendors/${v}`);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Make active" }).click();
    await expect(seen(page, "This vendor is inactive")).toHaveCount(0);
  });
});

test.describe("F09 expense with a receipt (desktop) and S52", () => {
  async function savedExpense(page: Page) {
    await page.goto("/expenses/expenses/new");
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("7.77");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0); // the form has gone, not just the URL
    await page.waitForLoadState("networkidle"); // and the new page is wired up
    return page.url().match(ID)![1];
  }

  test("F09-E1 a file over 25 MB is refused without uploading", async ({ page }) => {
    await savedExpense(page);
    let posted = false;
    page.on("request", (r) => { if (r.url().includes("/api/attachments/") && r.method() !== "GET") posted = true; });
    const big = Buffer.alloc(25 * 1024 * 1024 + 10);
    big.write("%PDF-1.4");
    await fileInput(page).setInputFiles({ name: "huge.pdf", mimeType: "application/pdf", buffer: big });
    await expect(seen(page, /larger than 25 MB|too large/i)).toBeVisible();
    expect(posted).toBe(false);
  });

  test("F09-E2 an iPhone HEIC photo is accepted", async ({ page }) => {
    await savedExpense(page);
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(32)]);
    await fileInput(page).setInputFiles({ name: "IMG_0042.HEIC", mimeType: "image/heic", buffer: heic });
    await expect(page.getByRole("link", { name: "IMG_0042.HEIC" })).toBeVisible();
  });

  test("F09-E3 a void expense takes no new files", async ({ page }) => {
    await savedExpense(page);
    await voidIt(page);
    await expect(seen(page, / is void$/)).toBeVisible();
    await expect(fileInput(page)).toHaveCount(0);
  });

  test("F09-N1 upload after the session ended: a clear message, nothing saved", async ({ page, context }) => {
    await savedExpense(page);
    await context.clearCookies();
    await fileInput(page).setInputFiles({ name: "late.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000", "hex") });
    await expect(seen(page, /signed out|sign in/i)).toBeVisible();
  });

  test("ISO-3 the second user can't see or attach to the first user's purchases", async ({ page, browser }) => {
    const v = await newVendor(page, `Private vendor ${uniq()}`);
    const bill = await newBill(page, v, `PV-${uniq()}`, "11.00");
    const other = await browser.newContext(asSecond);
    const p2 = await other.newPage();
    for (const url of [`/expenses/vendors/${v}`, `/expenses/vendors/${v}/edit`, `/expenses/bills/${bill}`]) {
      await p2.goto(url);
      await expect(seen(p2, /could not be found|couldn.t find/i)).toBeVisible();
      await expect(p2.getByText(/Private vendor/)).toHaveCount(0);
    }
    await p2.goto(`/expenses/pay-bills?vendor=${v}`);
    await expect(p2.getByText(/Private vendor/)).toHaveCount(0);
    await p2.goto(`/expenses/bills/new?vendor=${v}`);
    await expect(p2.getByText(/Private vendor/)).toHaveCount(0);
    const r = await p2.request.post("/api/attachments/start", {
      headers: { Origin: new URL(page.url()).origin },
      data: { name: "x.png", size: 10, transactionId: bill },
    });
    expect(r.status()).toBe(400);
    await other.close();
  });
});

test.describe("S46 audit log with purchases", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("S46-E2 purchases read plainly in the audit log, and removing a receipt is logged", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("m4audit"));
    await label(page, "Business name").fill("Audit Purchases Co");
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL("/");
    const v = await newVendor(page, "Audit Vendor");
    await page.goto(`/expenses/vendors/${v}/edit`);
    await page.getByRole("checkbox", { name: /Track payments for a 1099/ }).check();
    await label(page, /Tax ID/).fill("11-2223333");
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\?saved=1/);
    await page.goto("/expenses/expenses/new");
    await label(page, "Paid from").selectOption({ label: "Business credit card (card)" });
    await label(page, "Ref no.").fill("AUD-1");
    await pick(page, "Category line 1", "Office supplies");
    await label(page, "Category line 1 amount").fill("4.00");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0); // the form has gone, not just the URL
    await page.waitForLoadState("networkidle"); // and the new page is wired up
    await fileInput(page).setInputFiles({ name: "audit-receipt.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000", "hex") });
    await expect(page.getByRole("link", { name: "audit-receipt.png" })).toBeVisible();
    await page.goto("/settings/lists/attachments");
    await page.getByRole("button", { name: "Delete audit-receipt.png" }).click();
    await page.getByRole("button", { name: "Delete it" }).click();
    await expect(page.getByRole("link", { name: "audit-receipt.png" })).toHaveCount(0);

    await page.goto("/settings/audit-log");
    const main = page.locator("main");
    await expect(main).toContainText("Card charge AUD-1");
    await expect(main).not.toContainText(/cc charge/i);
    await expect(main).toContainText("tax ID");
    await expect(main).not.toContainText(/v1:/);
    await expect(main).toContainText("Attachment: audit-receipt.png");
  });
});
