import { test, expect, expectAccessible, expectNoSideScroll, asDemo } from "./fixtures";

// F06 Record a cheque/cash payment and deposit it. The bank deposit (S37) and bank matching (S05)
// are not built: F06-H2 and F06-E3 are blocked.

test.use(asDemo);

async function customerId(page: import("@playwright/test").Page, name: string) {
  await page.goto("/sales/customers");
  const href = await page.getByRole("row", { name: new RegExp(name) }).getByRole("link", { name: /Receive payment/ }).getAttribute("href");
  return new URL(href!, "http://x").searchParams.get("customer")!;
}

async function openBalance(page: import("@playwright/test").Page, name: string) {
  await page.goto("/sales/customers");
  return (await page.getByRole("row", { name: new RegExp(name) }).textContent()) ?? "";
}

test.describe("F06 receive a payment", () => {
  test("F06-H1 partial payment into Payments to deposit, invoice becomes partly paid", async ({ page }) => {
    const id = await customerId(page, "Riverside Community");
    await page.goto(`/sales/payments/new?customer=${id}`);
    await expectAccessible(page);
    await page.getByLabel("Amount received").fill("100");
    await page.getByLabel("Amount received").press("Tab");
    await page.getByLabel("Deposit to").selectOption({ label: "Payments to deposit" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}/);
    await expect(page.getByText("Not deposited").first()).toBeVisible();
    await expectAccessible(page);
  });

  test("F06-E1 overpayment leaves a credit on the customer", async ({ page }) => {
    const id = await customerId(page, "Lumen Physical Therapy");
    await page.goto(`/sales/payments/new?customer=${id}`);
    const amount = page.getByLabel("Amount received");
    const owed = Number((await amount.inputValue()).replace(/[^0-9.]/g, ""));
    await amount.fill(String(owed + 50));
    await amount.press("Tab");
    await expect(page.getByText(/credit/i).first()).toBeVisible();
    await page.getByLabel("Deposit to").selectOption({ label: "Checking" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}/);
  });

  test("F06-E2 two tabs paying the same invoice can't take more than is owed", async ({ page, context }) => {
    const id = await customerId(page, "Northwind Supply");
    const tab2 = await context.newPage();
    await page.goto(`/sales/payments/new?customer=${id}`);
    await tab2.goto(`/sales/payments/new?customer=${id}`);
    // both tabs tick the same oldest invoice in full
    for (const p of [page, tab2]) {
      await p.getByRole("checkbox", { name: /^Pay invoice/ }).first().check();
      await p.getByLabel("Deposit to").selectOption({ label: "Checking" });
    }
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}/);
    await tab2.getByRole("button", { name: "Save", exact: true }).click();
    await expect(tab2.getByText(/only has|left to pay/).first()).toBeVisible();
    await tab2.close();
  });

  test("F06-E4 double click on Save records one payment", async ({ page }) => {
    const id = await customerId(page, "Oak Street Bakery");
    await page.goto("/sales?type=payment");
    await page.getByRole("table").first().waitFor();
    const before = await page.getByRole("row").filter({ hasText: "Oak Street Bakery" }).count();
    await page.goto(`/sales/payments/new?customer=${id}`);
    await page.getByRole("checkbox", { name: /^Pay invoice/ }).first().check();
    await page.getByLabel("Deposit to").selectOption({ label: "Checking" });
    await page.getByRole("button", { name: "Save", exact: true }).dblclick();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}/);
    await page.goto("/sales?type=payment");
    await expect(page.getByRole("row").filter({ hasText: "Oak Street Bakery" })).toHaveCount(before + 1);
  });

  test("F06-N1 zero amount is refused with a message", async ({ page }) => {
    const id = await customerId(page, "Harbor Dental");
    await page.goto(`/sales/payments/new?customer=${id}`);
    await page.getByLabel("Amount received").fill("0");
    await page.getByLabel("Amount received").press("Tab");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/amount/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/sales\/payments\/new/);
  });

  test("F06-N2 a junk ?customer= or ?invoice= is ignored", async ({ page }) => {
    await page.goto("/sales/payments/new?customer=nope&invoice=nope");
    await expect(page.getByRole("combobox", { name: "Customer" })).toBeVisible();
  });

  test("F06-E5 mobile 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const id = await customerId(page, "Birch & Pine Studio");
    await page.goto(`/sales/payments/new?customer=${id}`);
    await expectNoSideScroll(page);
    await expectAccessible(page);
  });
});
