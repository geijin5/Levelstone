import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany, systemAccountId } from "@/lib/services/company";
import { createContact, createItem, listAccounts, UserError } from "@/lib/services/lists";
import { createInvoice, createPayment, getTransaction, listSales, openInvoices } from "@/lib/services/transactions";
import { balanceSheet, profitAndLoss } from "@/lib/services/reports";

let db: Db;
let co: string;
let customer: string;
let service: string;
let checking: string;
let undeposited: string;

const today = "2026-12-02";

beforeAll(async () => {
  const base = await freshDb(); // in memory, real migrations
  db = asUser(base, await makeUser(base)); // every query runs as that user, through RLS
  co = await createCompany(db, { name: "Test Books", timezone: "America/Chicago" });
  customer = await createContact(db, co, { kind: "customer", displayName: "Harbor Dental" });
  const income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  service = await createItem(db, co, { name: "Consulting", type: "service", unitPriceCents: 15000, incomeAccountId: income });
  checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  undeposited = await systemAccountId(db, co, "undeposited_funds");
});

const trialBalance = async () =>
  Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);

const arMatchesOpenInvoices = async () => {
  const ar = (await listAccounts(db, co)).find((a) => a.system_role === "accounts_receivable")!.balance_cents;
  const open = Number((await db.query<{ s: number }>(`select coalesce(sum(balance_cents),0)::bigint s from transactions where company_id=$1 and txn_type='invoice' and voided_at is null`, [co])).rows[0].s);
  // unapplied payment credits reduce A/R too
  const credits = Number((await db.query<{ s: number }>(`select coalesce(sum(balance_cents),0)::bigint s from transactions where company_id=$1 and txn_type='payment'`, [co])).rows[0].s);
  return ar === open - credits;
};

describe("vertical slice: invoice → payment → reports", () => {
  let inv1: string;
  let inv2: string;

  it("seeds a company with system accounts, terms and methods", async () => {
    const accts = await listAccounts(db, co);
    for (const role of ["accounts_receivable", "accounts_payable", "undeposited_funds", "retained_earnings", "opening_balance_equity"]) {
      expect(accts.some((a) => a.system_role === role)).toBe(true);
    }
    expect((await db.query(`select 1 from terms where company_id = $1`, [co])).rows.length).toBe(4);
  });

  it("creates invoices with numbers, totals and balanced postings", async () => {
    inv1 = await createInvoice(db, co, { customerId: customer, txnDate: "2026-10-01", dueDate: "2026-10-31", lines: [{ itemId: service, qty: "3", rateCents: "15000" }, { itemId: service, qty: "0.5", rateCents: "15000", description: "Follow-up" }] });
    inv2 = await createInvoice(db, co, { customerId: customer, txnDate: "2026-11-15", dueDate: "2026-12-15", lines: [{ itemId: service, qty: "2", rateCents: "15000" }] });
    const a = await getTransaction(db, co, inv1, today);
    expect(a?.doc_number).toBe("1001");
    expect(a?.total_cents).toBe(52500);
    expect(a?.lines).toHaveLength(2);
    expect(a?.is_overdue).toBe(true);
    expect((await getTransaction(db, co, inv2, today))?.doc_number).toBe("1002");
    expect(await trialBalance()).toBe(0);
    expect(await arMatchesOpenInvoices()).toBe(true);
  });

  it("applies a partial payment, then pays in full", async () => {
    await createPayment(db, co, { customerId: customer, txnDate: "2026-11-20", depositToAccountId: undeposited, amountCents: 20000, applications: [{ invoiceId: inv1, amountCents: 20000 }] });
    let a = await getTransaction(db, co, inv1, today);
    expect(a?.balance_cents).toBe(32500);
    expect(a?.status).toBe("partial");

    await createPayment(db, co, { customerId: customer, txnDate: "2026-12-01", depositToAccountId: checking, amountCents: 70000, applications: [{ invoiceId: inv1, amountCents: 32500 }, { invoiceId: inv2, amountCents: 30000 }] });
    a = await getTransaction(db, co, inv1, today);
    expect(a?.balance_cents).toBe(0);
    expect(a?.status).toBe("paid");
    expect(a?.links.map((l) => l.amount_cents)).toEqual([20000, 32500]);
    expect((await openInvoices(db, co, customer)).length).toBe(0);
    expect(await trialBalance()).toBe(0);
    expect(await arMatchesOpenInvoices()).toBe(true); // 7,500 unapplied stays as a credit
  });

  it("rejects over-application and payments for another customer's invoice", async () => {
    const inv3 = await createInvoice(db, co, { customerId: customer, txnDate: "2026-12-01", dueDate: "2026-12-31", lines: [{ itemId: service, qty: "1", rateCents: "15000" }] });
    await expect(createPayment(db, co, { customerId: customer, txnDate: today, depositToAccountId: checking, amountCents: 100, applications: [{ invoiceId: inv3, amountCents: 200 }] })).rejects.toThrow(UserError);
    await expect(createPayment(db, co, { customerId: customer, txnDate: today, depositToAccountId: checking, amountCents: 99999, applications: [{ invoiceId: inv3, amountCents: 99999 }] })).rejects.toThrow(/only has/);
    const other = await createContact(db, co, { kind: "customer", displayName: "Someone Else" });
    await expect(createPayment(db, co, { customerId: other, txnDate: today, depositToAccountId: checking, amountCents: 100, applications: [{ invoiceId: inv3, amountCents: 100 }] })).rejects.toThrow(/doesn't belong/);
    await expect(createPayment(db, co, { customerId: customer, txnDate: today, depositToAccountId: service, amountCents: 100, applications: [] })).rejects.toThrow(/Deposit to/);
    expect(await trialBalance()).toBe(0);
  });

  it("produces a P&L and a balance sheet that balances", async () => {
    const pl = await profitAndLoss(db, co, "2026-01-01", "2026-12-31");
    expect(pl.netIncome).toBe(52500 + 30000 + 15000);
    const bs = await balanceSheet(db, co, "2026-12-31", 1);
    expect(bs.checks?.[0].ok).toBe(true);
    expect(bs.totals.assets).toBe(bs.totals.liabilities + bs.totals.equity);
  });

  it("keeps closed periods closed", async () => {
    await db.query(`update companies set closing_date = '2026-10-31' where id = $1`, [co]);
    await expect(createInvoice(db, co, { customerId: customer, txnDate: "2026-10-15", dueDate: "2026-10-31", lines: [{ itemId: service, qty: "1", rateCents: "100" }] })).rejects.toThrow(/closed period/);
    await db.query(`update companies set closing_date = null where id = $1`, [co]);
  });

  it("validates input before touching the database", async () => {
    await expect(createInvoice(db, co, { customerId: customer, txnDate: "2026-12-02", dueDate: "2026-12-01", lines: [{ itemId: service, qty: "1", rateCents: "1" }] })).rejects.toThrow(/due date/);
    await expect(createContact(db, co, { kind: "customer", displayName: "harbor dental" })).rejects.toThrow(/already uses that name/);
  });

  it("lists sales with overdue computed from the company's today", async () => {
    const rows = await listSales(db, co, { today: "2026-12-20", status: "overdue" });
    expect(rows.every((r) => r.is_overdue)).toBe(true);
  });
});
