import { test, expect, asDemo, asStaff, seen, lastEmail, expectAccessible } from "./fixtures";

// Settings → Taxes: the tax form, each account's form line, the year-end emails (sent now from the
// page) and fresh copies of the pack. The scheduled sends are covered in test/year-end.test.ts.

test.describe("as an admin", () => {
  test.use(asDemo);

  test("TAX-1 tax form and lines; send the year-end emails now; download the pack", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("link", { name: "Taxes" }).click();
    await page.waitForURL("/settings/taxes");
    await expect(page.getByRole("heading", { name: "Taxes", level: 1 })).toBeVisible();
    // the streamed part (and the page title, which streams with it) has arrived
    const form = page.getByLabel("Form you file");
    await expect(form).toBeVisible();
    await expect(page).toHaveTitle(/Taxes/);
    await expectAccessible(page);

    // choose the form explicitly
    await form.selectOption("schedule_c");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(seen(page, "Tax form saved")).toBeVisible();

    // move an account to another line, then back to automatic
    const first = page.getByRole("combobox", { name: /^Form line for / }).first();
    const account = (await first.getAttribute("aria-label"))!.replace(/^Form line for /, "");
    await first.selectOption("27a");
    await expect(seen(page, `${account}: Line 27a: Other expenses (list them in Part V)`)).toBeVisible();
    await expect(page.getByRole("combobox", { name: `Form line for ${account}` })).toHaveValue("27a");
    await page.getByRole("combobox", { name: `Form line for ${account}` }).selectOption("");
    await expect(seen(page, `${account}: automatic`)).toBeVisible();

    // send the review reminder now; it goes to the business email (or the admins)
    await page.getByRole("button", { name: "Send the review reminder now" }).click();
    const sent = seen(page, /^Review reminder sent to /);
    await expect(sent).toBeVisible();
    const to = (await sent.textContent())!.replace(/^Review reminder sent to /, "").split(", ")[0];
    const review = await lastEmail(to);
    expect(review.subject).toMatch(/your fiscal year ends .*Time to check your books$/);

    await page.getByRole("button", { name: "Email last year’s pack now" }).click();
    await expect(seen(page, /^Last year’s pack sent to /)).toBeVisible();
    const pack = (await lastEmail(to)) as Awaited<ReturnType<typeof lastEmail>> & { attachments: { name: string }[] };
    expect(pack.subject).toMatch(/tax worksheet and year-end reports/);
    expect(pack.attachments.map((a) => a.name).some((n) => /tax-worksheet\.csv$/.test(n))).toBe(true);
    await page.reload();
    await expect(seen(page, /Review reminder: sent /)).toBeVisible();

    // fresh copies
    const pdf = await page.request.get("/settings/taxes/download?year=last&file=pdf");
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    const csv = await page.request.get("/settings/taxes/download?year=current&file=worksheet");
    expect(csv.headers()["content-type"]).toMatch(/^text\/csv/);
    expect(await csv.text()).toContain("Schedule C (Form 1040)");
  });
});

test.describe("as staff", () => {
  test.use(asStaff);

  test("TAX-2 staff can map lines but not change the form or send", async ({ page }) => {
    await page.goto("/settings/taxes");
    await expect(page.getByLabel("Form you file")).toBeDisabled();
    await expect(seen(page, "Only an admin can change the tax form.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send the review reminder now" })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Form line for / }).first()).toBeEnabled();
  });
});
