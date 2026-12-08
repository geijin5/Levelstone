import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { saveItem } from "@/lib/services/sales";
import { homeTodos, topCustomers } from "@/lib/services/dashboard";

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
