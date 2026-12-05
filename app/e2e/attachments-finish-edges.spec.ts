import type { Page } from "@playwright/test";
import { test, expect, asDemo, label, seen, fileInput } from "./fixtures";

// /replica-test, attachments finishing: edge and negative cases (AT-E*, AT-N*), BUG-034, BUG-035.
test.use(asDemo);

const uniq = () => Date.now().toString(36).slice(-6).toUpperCase() + Math.random().toString(36).slice(2, 5);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pdf = (name: string, size = 200) => {
  const b = Buffer.alloc(size, 0x20);
  b.write("%PDF-1.4\n");
  return { name, mimeType: "application/pdf", buffer: b };
};

async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await expect(page.locator("[cmdk-input]")).toBeFocused();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}`) }).first().click();
}

async function expenseLine(page: Page, amount = "3.00") {
  await pick(page, "Category line 1", "Office supplies");
  await label(page, "Category line 1 amount").fill(amount);
}

test.describe("attachments finishing: edges", () => {
  test("AT-E1 a save that's refused keeps the files; the retry attaches them", async ({ page }) => {
    const name = `retry-${uniq()}.pdf`;
    await page.goto("/expenses/expenses/new", { waitUntil: "networkidle" });
    await fileInput(page).setInputFiles(pdf(name));
    await expect(seen(page, /1 of 1 uploaded/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /Add at least one line/)).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toBeVisible();
    await expenseLine(page);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}\?saved=1/);
    await expect(page.getByRole("link", { name })).toBeVisible();
  });

  test("AT-E2 Save while a file is still uploading waits for it, with a message; nothing is saved", async ({ page }) => {
    await page.goto("/expenses/expenses/new", { waitUntil: "networkidle" });
    await page.route("**/api/attachments/*/upload*", async (r) => { await new Promise((res) => setTimeout(res, 2500)); await r.continue(); });
    await expenseLine(page);
    await fileInput(page).setInputFiles(pdf(`slow-${uniq()}.pdf`));
    await expect(seen(page, /Uploading/)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, /still uploading/)).toBeVisible();
    expect(page.url()).toMatch(/\/expenses\/expenses\/new$/);
    await expect(seen(page, /1 of 1 uploaded/)).toBeVisible();
  });

  test("AT-E3 Save and new: the files go on the first expense and the fresh form starts with none", async ({ page }) => {
    const name = `first-${uniq()}.pdf`;
    await page.goto("/expenses/expenses/new", { waitUntil: "networkidle" });
    await fileInput(page).setInputFiles(pdf(name));
    await expect(seen(page, /1 of 1 uploaded/)).toBeVisible();
    await expenseLine(page);
    await page.getByRole("button", { name: "Save and new" }).click();
    await page.waitForURL(/\/expenses\/expenses\/new\?saved=/);
    await expect(seen(page, /Here.s a fresh one/)).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveCount(0);
    const savedId = new URL(page.url()).searchParams.get("saved")!;
    await page.goto(`/expenses/expenses/${savedId}`);
    await expect(page.getByRole("link", { name })).toBeVisible();
  });

  test("AT-E4 keyboard only: Tab to the drop zone, Enter opens the file chooser, the file uploads", async ({ page }) => {
    const name = `keys-${uniq()}.pdf`;
    await page.goto("/sales/invoices/new", { waitUntil: "networkidle" });
    const zone = page.getByRole("button", { name: /^Drop files here, or browse/ });
    await zone.focus();
    await expect(zone).toBeFocused();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
    await chooser.setFiles(pdf(name));
    await expect(page.getByRole("listitem").filter({ hasText: name })).toBeVisible();
    await page.getByRole("button", { name: `Remove ${name}` }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveCount(0);
  });

  test("AT-E5 BUG-034 a long file name keeps its extension; a long-named spreadsheet is accepted", async ({ page }) => {
    await page.goto("/settings/lists/attachments", { waitUntil: "networkidle" });
    const stem = `Quarterly-statement-${uniq()}-${"x".repeat(200)}`;
    await fileInput(page).setInputFiles(pdf(`${stem}.pdf`));
    const link = page.getByRole("link", { name: /^Quarterly-statement-/ }).first();
    await expect(link).toBeVisible();
    expect((await link.textContent())!.endsWith(".pdf")).toBe(true);
    const res = await page.request.get((await link.getAttribute("href"))!);
    expect(res.headers()["content-disposition"]).toMatch(/\.pdf"?$/);
    const csv = `Bank-${uniq()}-${"y".repeat(215)}.csv`;
    await fileInput(page).setInputFiles({ name: csv, mimeType: "text/csv", buffer: Buffer.from("date,amount\n2026-12-01,4.50\n") });
    await expect(page.getByRole("link", { name: /^Bank-/ }).first()).toBeVisible();
  });

  test("AT-N1 BUG-035 junk sent to the upload routes is refused plainly, never a server error", async ({ page }) => {
    await page.goto("/settings/lists/attachments", { waitUntil: "networkidle" });
    const headers = { Origin: new URL(page.url()).origin, "Content-Type": "application/json" };
    const finish = await page.request.post("/api/attachments/00000000-0000-4000-8000-000000000000/finish", { headers, data: "null" });
    expect(finish.status()).toBe(400);
    const big = await page.request.post("/api/attachments/start", { headers, data: JSON.stringify({ name: "a.pdf", size: 1e20 }) });
    expect(big.status()).toBe(400);
    expect((await big.json()).error).toMatch(/larger than 25 MB/);
    const put = await page.request.put("/api/attachments/not-an-id/upload?token=x", { headers: { Origin: headers.Origin }, data: Buffer.from("x") });
    expect(put.status()).toBe(400);
  });
});
