import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { createExpense } from "@/lib/services/purchases";
import { createRecurring, listRecurring, nextDate, runRecurring, scheduleText, setRecurringActive, templateFromTransaction } from "@/lib/services/recurring";

// Recurring transactions: a template from an invoice or expense, made by the daily job on schedule.

const at = (day: string) => new Date(`${day}T15:00:00Z`);
let base: BaseDb, me: Db, uid: string, co: string, item: string, bank: string, rentAcct: string, pat: string, landlord: string;
const t = captureTransport();
const made = async (tpl: string) =>
  (await base.query<{ txn_type: string; txn_date: string; due_date: string | null; total_cents: string }>(
    `select txn_type, txn_date::text as txn_date, due_date::text as due_date, total_cents from transactions where recurring_template_id = $1 order by txn_date`, [tpl])).rows;

beforeAll(async () => {
  base = await freshDb();
  uid = await makeUser(base, "owner@recur.example");
  me = asUser(base, uid);
  co = await createCompany(me, { name: "Recur Books", timezone: "America/New_York" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  bank = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  rentAcct = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'expense' order by name limit 1`, [co])).rows[0].id;
  item = await createItem(me, co, { name: "Retainer", type: "service", incomeAccountId: income });
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat", email: "pat@example.test" });
  landlord = await createContact(me, co, { kind: "vendor", displayName: "Landlord" });
});

describe("recurring transactions", () => {
  it("steps dates by weeks, months (keeping the day, or the last day) and years", () => {
    expect(nextDate("2026-01-31", "month", 1, null)).toBe("2026-02-28");
    expect(nextDate("2026-02-28", "month", 1, 31)).toBe("2026-03-31");
    expect(nextDate("2026-01-15", "month", 3, 15)).toBe("2026-04-15");
    expect(nextDate("2026-12-10", "month", 1, null)).toBe("2027-01-10");
    expect(nextDate("2026-01-01", "week", 2, null)).toBe("2026-01-15");
    expect(nextDate("2024-02-29", "year", 1, null)).toBe("2025-02-28");
    expect(scheduleText("month", 1, 31)).toBe("Every month, on the last day");
    expect(scheduleText("week", 2, null)).toBe("Every 2 weeks");
  });

  it("an invoice repeats monthly, with its due date as many days out, and is emailed", async () => {
    const inv = await createInvoice(me, co, { customerId: pat, txnDate: "2026-11-01", dueDate: "2026-11-16", lines: [{ itemId: item, qty: "2", rateCents: "50000" }] });
    expect((await templateFromTransaction(me, co, inv)).template).toMatchObject({ customerId: pat, dueDays: 15, lines: [{ itemId: item, qty: "2.0000" }] });
    const id = await createRecurring(me, co, uid, inv, { name: "Pat retainer", unit: "month", every: 1, dayOfMonth: 1, startDate: "2026-12-01", autoSend: true, maxOccurrences: 3 }, "2026-11-20");
    await expect(createRecurring(me, co, uid, inv, { name: "Pat retainer", unit: "month", every: 1, startDate: "2026-12-01" }, "2026-11-20")).rejects.toThrow(/already have/);
    await expect(createRecurring(me, co, uid, inv, { name: "Past", unit: "month", every: 1, startDate: "2026-11-01" }, "2026-11-20")).rejects.toThrow(/past/);

    expect(await runRecurring(base, { now: at("2026-11-30"), transport: t, backoffMs: [] })).toMatchObject({ made: 0 });
    expect(await runRecurring(base, { now: at("2026-12-01"), transport: t, backoffMs: [] })).toMatchObject({ made: 1, sent: 1 });
    expect(await runRecurring(base, { now: at("2026-12-01"), transport: t, backoffMs: [] })).toMatchObject({ made: 0 }); // not twice
    expect(t.sent.at(-1)?.to).toBe("pat@example.test");
    expect(await made(id)).toEqual([{ txn_type: "invoice", txn_date: "2026-12-01", due_date: "2026-12-16", total_cents: 100000 }]);

    // three months later, it catches up and stops at 3
    await runRecurring(base, { now: at("2027-03-05"), transport: t, backoffMs: [] });
    expect((await made(id)).map((r) => r.txn_date)).toEqual(["2026-12-01", "2027-01-01", "2027-02-01"]);
    expect((await listRecurring(me, co)).find((r) => r.id === id)).toMatchObject({ is_active: false, next_run_on: null, occurrences: 3, amount_cents: 100000 });
  });

  it("an expense repeats; paused ones skip, and resuming moves past missed dates", async () => {
    const exp = await createExpense(me, co, { payeeId: landlord, paymentAccountId: bank, txnDate: "2026-11-05", lines: [{ kind: "category", accountId: rentAcct, amountCents: 120000 }] });
    const id = await createRecurring(me, co, uid, exp, { name: "Rent", unit: "month", every: 1, startDate: "2026-12-05" }, "2026-11-20");
    await setRecurringActive(me, co, id, false, "2026-11-20");
    await runRecurring(base, { now: at("2027-01-10"), transport: t });
    expect(await made(id)).toEqual([]);
    await setRecurringActive(me, co, id, true, "2027-01-10");
    expect((await listRecurring(me, co)).find((r) => r.id === id)?.next_run_on).toBe("2027-02-05");
    await runRecurring(base, { now: at("2027-02-05"), transport: t });
    expect(await made(id)).toEqual([{ txn_type: "expense", txn_date: "2027-02-05", due_date: null, total_cents: 120000 }]);
  });

  it("a template that can't be made stops, keeps its date and says why", async () => {
    const exp = await createExpense(me, co, { payeeId: landlord, paymentAccountId: bank, txnDate: "2026-11-05", lines: [{ kind: "category", accountId: rentAcct, amountCents: 5000 }] });
    const id = await createRecurring(me, co, uid, exp, { name: "Broken", unit: "week", every: 1, startDate: "2026-12-01" }, "2026-11-20");
    await base.query(`update recurring_templates set template = jsonb_set(template, '{paymentAccountId}', '"00000000-0000-0000-0000-000000000000"') where id = $1`, [id]);
    expect(await runRecurring(base, { now: at("2026-12-01"), transport: t })).toMatchObject({ failures: 1 });
    expect((await listRecurring(me, co)).find((r) => r.id === id)).toMatchObject({ is_active: false, next_run_on: "2026-12-01", occurrences: 0, last_error: expect.any(String) });
  });
});
