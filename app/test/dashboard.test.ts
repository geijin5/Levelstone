import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { saveItem } from "@/lib/services/sales";
import { homeTodos, topCustomers } from "@/lib/services/dashboard";
import { getStarted, setGetStartedHidden } from "@/lib/services/get-started";
import { createAccount } from "@/lib/services/accounting";
import { addFromFeed, importStatement, listFeed } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";

// Home: top customers by recent sales, and the "needs attention" list.

let base: BaseDb, me: Db, co: string;
beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Home Books", timezone: "America/New_York" });
});

describe("home", () => {
  it("ranks customers by the last 90 days' sales and lists what needs doing", async () => {
    const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
    const svc = await saveItem(me, co, null, { itemType: "service", name: "Work", incomeAccountId: income });
    const a = await createContact(me, co, { kind: "customer", displayName: "Alpha" });
    const b = await createContact(me, co, { kind: "customer", displayName: "Beta" });
    const sell = (c: string, date: string, cents: number, due = "2027-06-30") => createInvoice(me, co, { customerId: c, txnDate: date, dueDate: due, lines: [{ itemId: svc, qty: "1", rateCents: String(cents) }] });
    await sell(a, "2026-11-01", 1000);
    await sell(b, "2026-11-15", 5000, "2026-11-30"); // overdue on Dec 7
    await sell(a, "2026-01-01", 99999); // too long ago
    expect((await topCustomers(me, co, "2026-12-07")).map((c) => [c.name, c.cents])).toEqual([["Beta", 5000], ["Alpha", 1000]]);
    const todos = await homeTodos(me, co, "2026-12-07", { canWrite: true });
    expect(todos.map((t) => t.key)).toEqual(["overdue", "close"]);
    expect(todos[0].text).toBe("1 invoice overdue ($50)");
    expect(todos[1]).toMatchObject({ text: "November isn’t closed yet", href: "/accounting/close?month=2026-11" });
  });
});

describe("new books", () => {
  const doneKeys = async (c: string) => (await getStarted(me, c))?.steps.filter((s) => s.done).map((s) => s.key);
  const fresh = (name: string) => createCompany(me, { name, timezone: "America/New_York" });

  it("have no month to close", async () => {
    expect(await homeTodos(me, await fresh("Just Opened"), "2026-12-07", { canWrite: true })).toEqual([]);
  });

  it("get a checklist that ticks itself off and goes away when it's all done", async () => {
    const c = await fresh("Getting Started");
    expect(await getStarted(me, c)).toMatchObject({ done: 0, total: 4 });

    const bank = await createAccount(me, c, { name: "Main Street Checking", accountType: "bank", detailType: "checking" });
    expect(await doneKeys(c)).toEqual(["accounts"]);

    const text = "Date,Description,Amount\n12/01/2026,OFFICE PIZZA,-20.00\n12/02/2026,PAPER SHOP,-9.00";
    await importStatement(me, c, { accountId: bank, fileName: "s.csv", text, mapping: guessMapping(parseCsv(text)) });
    expect(await doneKeys(c)).toEqual(["accounts", "lines"]);

    const meals = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Meals'`, [c])).rows[0].id;
    const l = (await listFeed(me, c, { accountId: bank, tab: "for_review" }))[0];
    await addFromFeed(me, c, l.id, { splits: [{ accountId: meals, amountCents: Math.abs(l.amount_cents) }] });
    expect(await doneKeys(c)).toEqual(["accounts", "lines", "review"]);

    const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [c])).rows[0].id;
    const svc = await saveItem(me, c, null, { itemType: "service", name: "Work", incomeAccountId: income });
    const who = await createContact(me, c, { kind: "customer", displayName: "First Customer" });
    await createInvoice(me, c, { customerId: who, txnDate: "2026-12-03", dueDate: "2026-12-30", lines: [{ itemId: svc, qty: "1", rateCents: "5000" }] });
    expect(await getStarted(me, c)).toBeNull();
  });

  it("count a starter account with a statement in it, and Square sales, without an invoice", async () => {
    const c = await fresh("Square Seller");
    const checking = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [c])).rows[0].id;
    const ba = (await base.query<{ id: string }>(`insert into bank_accounts (company_id, account_id, name) values ($1,$2,'Square') returning id`, [c, checking])).rows[0].id;
    await base.query(`insert into bank_feed_txns (company_id, bank_account_id, external_id, posted_date, amount_cents, description, payee_guess) values ($1,$2,'square:pay:p1','2026-11-20',500,'Square sale','Square')`, [c, ba]);
    expect(await doneKeys(c)).toEqual(["accounts", "lines", "sale"]);
  });

  it("let an admin hide the checklist and bring it back, and nobody else", async () => {
    const c = await fresh("Hide It");
    const staffId = await makeUser(base);
    await base.query(`insert into company_members (company_id, user_id, role) values ($1,$2,'standard')`, [c, staffId]);
    await expect(setGetStartedHidden(asUser(base, staffId), c, true)).rejects.toThrow(/Only an admin/);
    expect(await getStarted(me, c)).toMatchObject({ hidden: false });
    await setGetStartedHidden(me, c, true);
    expect(await getStarted(me, c)).toMatchObject({ hidden: true, done: 0 });
    await setGetStartedHidden(me, c, false);
    expect(await getStarted(me, c)).toMatchObject({ hidden: false, done: 0 });
  });
});
