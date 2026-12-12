import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "@playwright/test";
import { test, expect, asDemo, asViewer, label, seen, expectAccessible } from "./fixtures";

// Cash-flow forecast, month-end close, customer portal, email in, and the Home cards.
// The services behind them: test/cashflow, month-close, portal, inbox and dashboard .test.ts.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
async function pick(page: Page, combo: string, option: string) {
  await page.getByRole("combobox", { name: combo }).click();
  await page.keyboard.type(option);
  await page.getByRole("option", { name: new RegExp(`^${esc(option)}(\\s|$)`) }).first().click();
}
const uniq = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64");

test.describe("as an admin", () => {
  test.use(asDemo);

  test("HOME-2 Home shows what needs attention, cash ahead and top customers", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Cash, next 90 days" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Top customers, last 90 days" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
    await expect(seen(page, /last month by this date/)).toBeVisible();
    await expectAccessible(page);
  });

  test("FORECAST-1 the cash-flow forecast, week by week", async ({ page }) => {
    await page.goto("/reports");
    await page.getByRole("link", { name: /Cash-flow forecast/ }).click();
    await page.waitForURL(/\/reports\/cash-flow-forecast/);
    await expect(page.getByRole("heading", { name: "Cash-flow forecast", level: 1 })).toBeVisible();
    await expect(page.getByRole("table", { name: "Cash forecast by week" }).getByRole("row")).toHaveCount(14); // header + 13 weeks
    await expectAccessible(page);
    await page.getByRole("link", { name: "30 days" }).click();
    await expect(page.getByRole("table", { name: "Cash forecast by week" }).getByRole("row")).toHaveCount(6);
  });

  test("CLOSE-1 the month-end checklist", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Close the month" }).first().click();
    await page.waitForURL(/\/accounting\/close/);
    await expect(page.getByRole("heading", { name: "Close the month", level: 1 })).toBeVisible();
    await expect(seen(page, "Reconcile every bank and card account")).toBeVisible();
    await expect(page.getByRole("heading", { name: /: \d of 5 done$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Close / })).toBeVisible();
    await expectAccessible(page);
  });

  test("PORTAL-1 a customer's portal: their invoices, open one to pay, and a statement", async ({ page, browser }) => {
    const name = `Portal customer ${uniq()}`;
    await page.goto("/sales/customers/new");
    await label(page, /Display name/).fill(name);
    await page.getByRole("button", { name: "Save" }).click();
    await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}\?saved=1/);
    const customerUrl = page.url().split("?")[0];
    await page.goto("/sales/invoices/new");
    await pick(page, "Customer", name);
    await pick(page, "Line 1 product or service", "Design hours");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}\?saved=1/);
    const invoiceId = page.url().match(/invoices\/([0-9a-f-]{36})/)![1];

    await page.goto(customerUrl);
    await page.getByRole("button", { name: "Make a portal link" }).click();
    const link = page.getByRole("textbox", { name: "Portal link" });
    await expect(link).toHaveValue(/\/portal\/[A-Za-z0-9_-]{43}$/);
    const url = await link.inputValue();
    await expectAccessible(page);

    // the customer, not signed in
    const ctx = await browser.newContext();
    const them = await ctx.newPage();
    await them.goto(url);
    await expect(them.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(them.getByRole("table", { name: "Open invoices" }).getByRole("row")).toHaveCount(2);
    await expect(them.getByRole("table", { name: "Open invoices" })).toContainText("Not paid");
    await expectAccessible(them);
    const pdf = await them.request.get(`${url}/statement`);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    await them.getByRole("button", { name: /^View and pay/ }).click();
    await them.waitForURL(/\/pay\/[A-Za-z0-9_-]{43}$/);
    await expect(them.getByText(name).first()).toBeVisible();

    await page.reload();
    await expect(seen(page, /Last opened/)).toBeVisible();

    // paid: it moves to Paid, with a receipt
    await page.goto(`/sales/payments/new?customer=${customerUrl.split("/").pop()}&invoice=${invoiceId}`);
    await label(page, "Deposit to").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}\?saved=1/);
    await them.goto(url);
    await expect(them.getByRole("table", { name: "Open invoices" })).toHaveCount(0);
    const paid = them.getByRole("table", { name: "Paid invoices" });
    await expect(paid).toContainText("Paid");
    const receipt = paid.getByRole("link", { name: /^Receipt:/ });
    await expect(receipt).toHaveCount(1);
    const r = await them.request.get(new URL((await receipt.getAttribute("href"))!, url).toString());
    expect(r.headers()["content-type"]).toBe("application/pdf");
    await expectAccessible(them);
    await ctx.close();
  });

  test("INBOX-1 a receipt emailed in becomes an expense with its file", async ({ page }) => {
    await page.goto("/expenses/inbox");
    const address = await page.getByRole("textbox", { name: "Bills address" }).inputValue();
    expect(address).toMatch(/^[a-z0-9]+@in\.example\.test$/);
    await expectAccessible(page);
    const subject = `Receipt ${uniq()}`;
    const r = await page.request.post("/api/webhooks/inbound-email", {
      headers: { "X-Inbound-Secret": "e2e-inbound-secret" },
      data: { FromFull: { Email: "billing@shop.test", Name: "Shop" }, ToFull: [{ Email: address }], Subject: subject, TextBody: "Total: $64.20", MessageID: subject, Attachments: [{ Name: "receipt.pdf", ContentType: "application/pdf", Content: PDF }] },
    });
    expect(await r.json()).toEqual({ status: "saved" });
    expect((await page.request.post("/api/webhooks/inbound-email", { headers: { "X-Inbound-Secret": "wrong" }, data: {} })).status()).toBe(401);

    await page.reload();
    const form = page.getByRole("form", { name: `Add ${subject}` });
    await expect(form.getByRole("textbox", { name: "Amount" })).toHaveValue("64.20");
    await form.getByRole("combobox", { name: "Category" }).selectOption({ index: 1 });
    await form.getByRole("button", { name: "Add expense" }).click();
    await page.waitForURL(/\/expenses\/expenses\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("link", { name: /receipt\.pdf/ }).first()).toBeVisible();
    await page.goto("/expenses/inbox?show=done");
    await expect(page.getByRole("heading", { name: subject })).toBeVisible();
  });

  test("INBOX-2 the Cloudflare script hands over a raw email, with a file over 10 MB whole", async ({ page, baseURL }) => {
    await page.goto("/expenses/inbox");
    const address = await page.getByRole("textbox", { name: "Bills address" }).inputValue();
    // the script exactly as it's pasted into Cloudflare, with only the address changed
    const source = fs.readFileSync(path.join(__dirname, "..", "deploy", "cloudflare", "email-worker.js"), "utf8");
    expect(source).toContain('"https://books.example.com"');
    const file = path.join(test.info().outputPath(), "worker.mjs");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source.replace("https://books.example.com", baseURL!).replace("body: message.raw,", 'body: message.raw, duplex: "half",')); // Node needs duplex to send a stream
    const run = (to: string, raw: string, secret: string) => {
      const mail = `${file}.eml`;
      fs.writeFileSync(mail, raw);
      const js = `import fs from "node:fs"; import w from ${JSON.stringify(pathToFileURL(file).href)};
        let rejected = null;
        try { await w.email({ to: ${JSON.stringify(to)}, raw: new Blob([fs.readFileSync(${JSON.stringify(mail)})]).stream(), setReject: (r) => { rejected = r; } }, { INBOUND_EMAIL_SECRET: ${JSON.stringify(secret)} }); console.log("rejected=" + rejected); }
        catch (e) { console.log("threw=" + e.message); }`;
      return execFileSync(process.execPath, ["--input-type=module", "-e", js], { encoding: "utf8" });
    };
    const subject = `Scan ${uniq()}`;
    const pdf = Buffer.concat([Buffer.from(PDF, "base64"), Buffer.alloc(11 * 1024 * 1024, 0x20)]);
    const raw = [
      "From: Shop <billing@shop.test>", `To: ${address}`, `Subject: ${subject}`, `Message-ID: <${uniq()}@shop.test>`, "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="b1"', "", "--b1", "Content-Type: text/plain; charset=utf-8", "", "Total: $31.75", "--b1",
      'Content-Type: application/pdf; name="scan.pdf"', 'Content-Disposition: attachment; filename="scan.pdf"', "Content-Transfer-Encoding: base64", "",
      pdf.toString("base64").replace(/.{76}/g, "$&\r\n"), "--b1--", "",
    ].join("\r\n");
    expect(run(address, raw, "e2e-inbound-secret")).toContain("Levelstone: saved\nrejected=null");
    expect(run(address, raw, "e2e-inbound-secret")).toContain("Levelstone: duplicate\nrejected=null"); // sent again after a failed delivery
    expect(run("nobody@in.example.test", raw, "e2e-inbound-secret")).toContain("rejected=No such address");
    expect(run(address, raw, "wrong")).toContain("threw=Levelstone answered 401");

    await page.reload();
    const form = page.getByRole("form", { name: `Add ${subject}` });
    await expect(form).toHaveCount(1);
    await expect(form.getByRole("textbox", { name: "Amount" })).toHaveValue("31.75");
    const href = await page.getByRole("link", { name: /scan\.pdf/ }).first().getAttribute("href");
    expect((await (await page.request.get(href!)).body()).equals(pdf)).toBe(true);
  });
});

test.describe("as a view-only member", () => {
  test.use(asViewer);

  test("VIEW-3 sees the forecast and the checklist, but can't close or add from the inbox", async ({ page }) => {
    await page.goto("/reports/cash-flow-forecast");
    await expect(page.getByRole("heading", { name: "Cash-flow forecast", level: 1 })).toBeVisible();
    await page.goto("/accounting/close");
    await expect(seen(page, "An admin closes the month once the list is done.")).toBeVisible();
    await page.goto("/expenses/inbox");
    await expect(page.getByRole("textbox", { name: "Bills address" })).toHaveCount(0);
  });
});

const step = (page: Page, key: string) => page.locator(`[data-step="${key}"]`).filter({ visible: true });

test.describe("self-hosting", () => {
  test.describe("the server's owner", () => {
    test.use(asDemo);
    test("SERVER-1 sees what's left to set up on Home, and works through it in Settings", async ({ page }) => {
      await page.goto("/");
      const card = page.getByRole("heading", { name: /Finish setting up your server: \d of 8 done/ });
      await expect(card).toBeVisible();
      await page.getByRole("link", { name: "Open setup" }).click();
      await page.waitForURL(/\/settings\/server/);
      await expect(page.getByRole("heading", { name: "Server setup", level: 1 })).toBeVisible();

      // the address is http://localhost here, not https
      await expect(step(page, "address")).toHaveAttribute("data-state", "todo");
      await expect(step(page, "address").getByText(/isn’t https|isn't https/)).toBeVisible();
      // the daily job: run it, and the step notices
      const res = await page.request.get("/api/cron/cleanup", { headers: { Authorization: "Bearer e2e-cron-secret" } });
      expect(res.ok()).toBe(true);
      await page.reload();
      await expect(step(page, "cron")).toHaveAttribute("data-state", "done");
      await expect(step(page, "cron")).toContainText("Last ran less than an hour ago");

      // the owner's own tick, and undo
      const key = step(page, "key");
      await key.getByRole("button", { name: "I’ve done this" }).click();
      await expect(key).toHaveAttribute("data-state", "done");
      await key.getByRole("button", { name: "Undo" }).click();
      await expect(key).toHaveAttribute("data-state", "todo");

      // commands are there to copy
      await expect(step(page, "backup").getByText("docker compose exec backup sh /backup.sh", { exact: false })).toBeVisible();
      await expectAccessible(page);

      // hide it from Home, and bring it back
      await page.getByRole("button", { name: "Hide from Home" }).click();
      await expect(page.getByRole("button", { name: "Show on Home again" })).toBeVisible();
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Cash, next 90 days" })).toBeVisible();
      await expect(card).toHaveCount(0);
      await page.goto("/settings");
      await page.getByRole("link", { name: "Server setup" }).click();
      await page.getByRole("button", { name: "Show on Home again" }).click();
      await expect(page.getByRole("button", { name: "Hide from Home" })).toBeVisible();
    });
  });

  test.describe("anyone else", () => {
    test.use(asViewer);
    test("SERVER-2 doesn't see it", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: /Finish setting up your server/ })).toHaveCount(0);
      await page.goto("/settings/server");
      await expect(seen(page, /for the owner of a self-hosted server/)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Needed" })).toHaveCount(0);
      await page.goto("/settings");
      await expect(page.getByRole("link", { name: "Server setup" })).toHaveCount(0);
    });
  });
});
