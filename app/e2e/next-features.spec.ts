import type { Page } from "@playwright/test";
import { codeAt, stepNow } from "../src/lib/auth/totp";
import { test, expect, asDemo, asViewer, expectAccessible, expectNoSideScroll, fileInput, freshEmail, label, lastEmail, seen, signUpAndConfirm } from "./fixtures";

// Two-step sign-in, receipts for something already in the books, and Square loans.
// The services behind them: test/two-step, receipt-match and loans .test.ts.
const PW = "a long e2e password";
const uniq = () => Date.now().toString(36).slice(-5);
const PHONE = { width: 360, height: 740 };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function signOut(page: Page) {
  await page.context().clearCookies({ name: "ledger_session" });
  await page.goto("/sign-in");
}
async function signIn(page: Page, email: string, next = "") {
  await page.goto(`/sign-in${next}`);
  await label(page, "Email").fill(email);
  await label(page, "Password").fill(PW);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("TWO two-step sign-in", () => {
  test("TWO-1 turn it on, sign in with a code and with a backup code, trust a device, turn it off", async ({ page }) => {
    test.setTimeout(90_000);
    const email = freshEmail("twostep");
    await signUpAndConfirm(page, email, PW);
    await page.goto("/account");
    await label(page, "Your password").first().fill("not my password");
    await page.getByRole("button", { name: "Set it up" }).click();
    await expect(seen(page, "That password isn’t right")).toBeVisible();
    await label(page, "Your password").first().fill(PW);
    await page.getByRole("button", { name: "Set it up" }).click();
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
    await expectAccessible(page);
    await page.setViewportSize(PHONE);
    await expectNoSideScroll(page);
    await page.screenshot({ path: "e2e/.results/two-step-phone.png", fullPage: true });
    const secret = (await page.getByLabel("Key", { exact: true }).innerText()).replace(/\s/g, "");
    await label(page, "Code from the app").fill("000000");
    await page.getByRole("button", { name: "Turn it on" }).click();
    await expect(seen(page, /That code isn’t right/)).toBeVisible();
    await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
    const used = stepNow();
    await label(page, "Code from the app").fill(codeAt(secret, used));
    await page.getByRole("button", { name: "Turn it on" }).click();
    await expect(page.getByRole("list", { name: "Backup codes" })).toBeVisible();
    const codes = await page.getByRole("list", { name: "Backup codes" }).getByRole("listitem").allInnerTexts();
    expect(codes).toHaveLength(10);
    await expectAccessible(page);
    await page.getByRole("button", { name: "I’ve saved them" }).click();
    await expect(seen(page, /You have 10 backup codes left/)).toBeVisible();
    expect((await lastEmail(email)).subject).toMatch(/Two-step sign-in is on/);

    // the password alone isn't enough, and neither is a code that's been used
    await signOut(page);
    await signIn(page, email, "?next=%2Faccount");
    await page.waitForURL(/\/sign-in\/code\?next=%2Faccount/);
    await expectAccessible(page);
    await expectNoSideScroll(page);
    await page.goto("/account");
    await expect(page).toHaveURL(/\/sign-in\?/);
    await page.goto("/sign-in/code?next=%2Faccount");
    await page.getByRole("textbox", { name: "Code" }).fill(codeAt(secret, used));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(seen(page, /That code isn’t right/)).toBeVisible();
    // the next code along, which the server allows for a clock that's a little fast
    await page.getByRole("textbox", { name: "Code" }).fill(codeAt(secret, Math.max(used, stepNow()) + 1));
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/account$/);

    // an emailed link still asks; a backup code works; this device is then trusted
    await signOut(page);
    await page.goto("/sign-in/link");
    await label(page, "Email").fill(email);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await page.waitForURL(/check-email/);
    await page.goto((await lastEmail(email)).links[0]);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/sign-in\/code/);
    await page.getByRole("textbox", { name: "Code" }).fill(codes[0]);
    await page.getByRole("checkbox", { name: /Don’t ask again/ }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/setup/);
    await signOut(page);
    await signIn(page, email, "?next=%2Faccount");
    await page.waitForURL(/\/account$/);
    await expect(seen(page, /You have 9 backup codes left/)).toBeVisible();

    await page.getByRole("button", { name: "Turn it off" }).click();
    const off = page.getByRole("form", { name: "Turn off two-step sign-in" });
    await off.getByLabel("Your password").fill(PW);
    await off.getByLabel("Code from the app").fill(codes[1]);
    await off.getByRole("button", { name: "Turn it off" }).click();
    await expect(page.getByRole("button", { name: "Set it up" })).toBeVisible();
  });

  test("TWO-2 the code page is only for someone who just gave their password", async ({ page }) => {
    await page.goto("/sign-in/code");
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});

test.describe("MATCH receipts for what's already in the books", () => {
  test.use(asDemo);

  /** an expense of this amount, dated today */
  async function expense(page: Page, dollars: string) {
    await page.goto("/expenses/receipt");
    await label(page, "Total").fill(dollars);
    await page.getByRole("combobox", { name: "What was it for?" }).click();
    await page.getByRole("listbox").getByRole("option").first().click();
    await page.getByRole("button", { name: "Save and view" }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    return page.url().match(/expenses\/([0-9a-f-]{36})/)![1];
  }
  const odd = () => `${300 + Math.floor(Math.random() * 600)}.${String(10 + Math.floor(Math.random() * 89))}`;

  test("MATCH-1 an emailed receipt is attached to the expense it's for, not added again", async ({ page }) => {
    const dollars = odd(), id = await expense(page, dollars);
    await page.goto("/expenses/inbox");
    const address = await page.getByRole("textbox", { name: "Bills address" }).inputValue();
    const subject = `Match ${uniq()}`;
    await page.request.post("/api/webhooks/inbound-email", {
      headers: { "X-Inbound-Secret": "e2e-inbound-secret" },
      data: { FromFull: { Email: "billing@shop.test", Name: "Shop" }, ToFull: [{ Email: address }], Subject: subject, TextBody: `Total: $${dollars}`, MessageID: subject, Attachments: [{ Name: "emailed.pdf", ContentType: "application/pdf", Content: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64") }] },
    });
    await page.reload();
    const form = page.getByRole("form", { name: `Add ${subject}` });
    const found = form.getByRole("region", { name: "Already in your books?" });
    await expect(found).toBeVisible();
    await expectAccessible(page);
    await page.setViewportSize(PHONE);
    await expectNoSideScroll(page);
    await found.screenshot({ path: "e2e/.results/match-phone.png" });
    // another amount is another expense: the hint goes, and comes back with the amount
    await form.getByRole("textbox", { name: "Amount" }).fill("1.23");
    await expect(found).toBeHidden();
    await form.getByRole("textbox", { name: "Amount" }).fill(dollars);
    await found.getByRole("button", { name: /Attach to this/ }).click();
    await page.waitForURL(new RegExp(`/expenses/expenses/${id}$`));
    await expect(page.getByRole("link", { name: /emailed\.pdf/ }).first()).toBeVisible();
    await page.goto("/expenses/inbox?show=done");
    await expect(page.getByRole("heading", { name: subject })).toBeVisible();
  });

  test("MATCH-2 a photo of a receipt, too", async ({ page }) => {
    // a receipt nothing could be read from: what's typed stays
    await page.route("**/api/receipts/read", (r) => r.fulfill({ json: { totalCents: null, date: null, merchant: null, vendor: null, categoryId: null, note: null } }));
    const dollars = odd(), id = await expense(page, dollars);
    await page.setViewportSize(PHONE);
    await page.goto("/expenses/receipt");
    await label(page, "Total").fill(dollars);
    const found = page.getByRole("region", { name: "Already in your books?" });
    await found.getByRole("button", { name: /Attach to this/ }).click();
    await expect(seen(page, "Take a photo of the receipt first")).toBeVisible();
    await fileInput(page).setInputFiles({ name: "snapped.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByRole("button", { name: "Retake" })).toBeVisible();
    await expectNoSideScroll(page);
    await found.getByRole("button", { name: /Attach to this/ }).click();
    await page.waitForURL(new RegExp(`/expenses/expenses/${id}$`));
    await expect(page.getByRole("link", { name: /snapped\.png/ }).first()).toBeVisible();
  });
});

test.describe("LOAN Square loans", () => {
  test("LOAN-1 add one, match Square's balance, see what's left, stop tracking it", async ({ page }) => {
    await signUpAndConfirm(page, freshEmail("loan"), PW);
    await label(page, "Business name").fill(`Loan shop ${uniq()}`);
    await page.getByRole("button", { name: "Create my books" }).click();
    await page.waitForURL((u) => u.pathname !== "/setup");
    await page.goto("/banking/square-loans");
    await expectAccessible(page);
    const form = page.getByRole("form", { name: "Add a loan" });
    await form.getByRole("textbox", { name: "Amount borrowed" }).fill("1000");
    await form.getByRole("button", { name: "Add the loan" }).click();
    await expect(seen(page, /Enter Square’s fee/)).toBeVisible();
    await form.getByRole("textbox", { name: "Square’s fee" }).fill("130");
    await form.getByLabel("Date it arrived").fill("2026-01-05");
    await expect(form).toContainText("$1,130.00");
    await expect(form).toContainText("13.0% of the loan");
    await form.getByRole("button", { name: "Add the loan" }).click();
    await expect(page.getByRole("heading", { name: /^Loan from/ })).toBeVisible();
    await expect(seen(page, "The deposit isn’t in your books yet")).toBeVisible();

    await page.getByRole("button", { name: "Match Square’s balance" }).click();
    await label(page, "Square says is left").fill("565");
    await page.getByRole("button", { name: "Record the difference" }).click();
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
    await page.getByText("1 repayment recorded").click();
    await expect(page.getByRole("table", { name: /Repayments/ })).toContainText("500.00");
    await expectAccessible(page);
    await page.screenshot({ path: "e2e/.results/loan-desktop.png", fullPage: true });
    await page.setViewportSize(PHONE);
    await expectNoSideScroll(page);
    await page.screenshot({ path: "e2e/.results/loan-phone.png", fullPage: true });

    await page.getByRole("button", { name: "Stop tracking" }).click();
    await page.getByRole("button", { name: "Stop tracking" }).click();
    await expect(page.getByRole("heading", { name: "Add your Square loan" })).toBeVisible();
  });
});

test.describe("LOAN as a viewer", () => {
  test.use(asViewer);
  test("LOAN-2 can look but not add", async ({ page }) => {
    await page.goto("/banking/square-loans");
    await expect(seen(page, "No loans are tracked here yet.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add the loan" })).toHaveCount(0);
  });
});
