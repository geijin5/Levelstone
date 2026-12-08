import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { createBill } from "@/lib/services/purchases";
import { saveItem } from "@/lib/services/sales";
import { createRecurring } from "@/lib/services/recurring";
import { setEstTaxSettings } from "@/lib/services/estimated-tax";
import { cashForecast } from "@/lib/services/cashflow";

// Cash-flow forecast: bank balance today, plus invoices and bills at their due dates, plus recurring.

let base: BaseDb, me: Db, co: string, uid: string;
const acct = async (name: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;

beforeAll(async () => {
  base = await freshDb();
  uid = await makeUser(base);
  me = asUser(base, uid);
  co = await createCompany(me, { name: "Forecast Books", timezone: "America/New_York" });
  await setEstTaxSettings(me, co, { enabled: false, percent: 25 });
});

describe("cash-flow forecast", () => {
  it("projects the balance, finds the low point, and counts overdue as today", async () => {
    const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
    const pat = await createContact(me, co, { kind: "customer", displayName: "Pat" });
    const vendor = await createContact(me, co, { kind: "vendor", displayName: "Landlord" });
    const svc = await saveItem(me, co, null, { itemType: "service", name: "Work", incomeAccountId: income });
    const bankNow = (await cashForecast(me, co, "2026-12-07", 30)).start_cents;
    await createInvoice(me, co, { customerId: pat, txnDate: "2026-11-01", dueDate: "2026-11-30", lines: [{ itemId: svc, qty: "1", rateCents: "50000" }] }); // overdue
    await createInvoice(me, co, { customerId: pat, txnDate: "2026-12-01", dueDate: "2026-12-20", lines: [{ itemId: svc, qty: "1", rateCents: "30000" }] });
    await createBill(me, co, { vendorId: vendor, txnDate: "2026-12-01", dueDate: "2026-12-10", lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 200000 }] });
    await createInvoice(me, co, { customerId: pat, txnDate: "2026-12-01", dueDate: "2027-03-01", lines: [{ itemId: svc, qty: "1", rateCents: "99999" }] }); // past 30 days

    const f = await cashForecast(me, co, "2026-12-07", 30);
    expect(f.items.map((i) => [i.date, i.kind, i.cents, !!i.overdue])).toEqual([
      ["2026-12-07", "invoice", 50000, true],
      ["2026-12-10", "bill", -200000, false],
      ["2026-12-20", "invoice", 30000, false],
    ]);
    expect(f.overdue_in_cents).toBe(50000);
    expect(f.low).toEqual({ date: "2026-12-10", cents: bankNow + 50000 - 200000 });
    expect(f.end_cents).toBe(bankNow - 120000);
    expect(f.weeks).toHaveLength(5);
    expect(f.weeks[0]).toMatchObject({ start: "2026-12-07", end: "2026-12-13", in_cents: 50000, out_cents: 200000 });

    // a monthly recurring bill of $500, due 10 days after it's made
    const rent = await createBill(me, co, { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-11", lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 50000 }] });
    await createRecurring(me, co, uid, rent, { name: "Rent", unit: "month", every: 1, dayOfMonth: 1, startDate: "2027-01-01" }, "2026-12-07");
    const g = await cashForecast(me, co, "2026-12-07", 60);
    expect(g.items.filter((i) => i.kind === "recurring_out").map((i) => [i.date, i.cents])).toEqual([["2027-01-11", -50000]]);
  });
});
