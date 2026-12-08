import { test, expect, asDemo, asViewer, seen, freshEmail, lastEmail, expectAccessible, signUpAndConfirm } from "./fixtures";

// Settings → Users: invite by email, the invited person signs up and joins, the admin changes their
// role and removes them. The service rules: test/members.test.ts.

test("USERS-1 invite a bookkeeper; they join; change their role; remove them", async ({ browser }) => {
  const email = freshEmail("bookkeeper");
  const admin = await browser.newContext(asDemo);
  const page = await admin.newPage();
  await page.goto("/settings");
  await page.getByRole("link", { name: "Users", exact: true }).click();
  await page.waitForURL("/settings/users");
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await expectAccessible(page);
  const form = page.getByRole("form", { name: "Invite someone" });
  await form.getByRole("textbox", { name: "Email" }).fill(email);
  await form.getByRole("combobox", { name: "Role" }).selectOption("accountant");
  await form.getByRole("button", { name: "Send invitation" }).click();
  await expect(seen(page, `Invitation sent to ${email}`)).toBeVisible();
  await expect(page.getByRole("table", { name: "Invitations not accepted yet" })).toContainText(email);

  const mail = await lastEmail(email);
  expect(mail.subject).toMatch(/invited you to Juniper Lane Design Co\. on /);
  const link = mail.links.find((l) => l.includes("/invite?token="))!;

  // the invited person: the link, then a new account, then join from setup
  const them = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const p2 = await them.newPage();
  await p2.goto(link);
  await expect(p2.getByRole("heading", { name: "You’re invited" })).toBeVisible();
  await expect(seen(p2, /as Accountant/)).toBeVisible();
  await expectAccessible(p2);
  await signUpAndConfirm(p2, email);
  await expect(p2.getByRole("heading", { name: "You’ve been invited" })).toBeVisible();
  await p2.getByRole("button", { name: "Join Juniper Lane Design Co." }).click();
  await p2.waitForURL(/\/\?joined=1/);
  await expect(p2.getByText("Juniper Lane Design Co.").first()).toBeVisible();

  // the admin sees them, changes the role, removes them
  await page.reload();
  const row = page.getByRole("table", { name: "People with access" }).getByRole("row").filter({ hasText: email });
  await expect(row.getByRole("combobox", { name: `Role for ${email}` })).toHaveValue("accountant");
  await row.getByRole("combobox", { name: `Role for ${email}` }).selectOption("reports_only");
  await expect(seen(page, `${email} is now View only`)).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: `Remove ${email}` }).click();
  await expect(seen(page, `${email} removed`)).toBeVisible();
  await expect(page.getByRole("table", { name: "People with access" })).not.toContainText(email);

  // and they're back to setting up their own books
  await p2.goto("/");
  await p2.waitForURL("**/setup");
  await admin.close();
  await them.close();
});

test.describe("as a viewer", () => {
  test.use(asViewer);
  test("USERS-2 a viewer sees who has access but can't invite or change anyone", async ({ page }) => {
    await page.goto("/settings/users");
    await expect(page.getByRole("table", { name: "People with access" })).toBeVisible();
    await expect(page.getByRole("form", { name: "Invite someone" })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Role for / })).toHaveCount(0);
    await expect(seen(page, "Only an admin can invite people or change roles.")).toBeVisible();
  });
});
