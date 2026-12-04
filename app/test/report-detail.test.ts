import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { createBill, createExpense, payBills, saveVendor } from "@/lib/services/purchases";
import { profitAndLoss } from "@/lib/services/reports";
import { aging, generalLedger, trialBalance } from "@/lib/services/report-detail";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string, rent: string, income: string, customer: string, vendor: string, service: string;
let inv: string, bill: string;
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const net = (r: Awaited<ReturnType<typeof profitAndLoss>>) => r.netIncome;

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Report Books", timezone: "America/Chicago" });
  checking = await acct("Checking");
  rent = await acct("Rent");
  income = await acct("Service income");
  customer = await createContact(db, co, { kind: "customer", displayName: "Harbor Dental" });
  service = await createItem(db, co, { name: "Consulting", type: "service", unitPriceCents: 10000, incomeAccountId: income });
  vendor = await saveVendor(db, co, null, { displayName: "Maple Row Properties" });
  // $1,000 invoice in May, due June 1; $400 paid in June, $600 in August
  inv = await createInvoice(db, co, { customerId: customer, txnDate: "2026-05-10", dueDate: "2026-06-01", lines: [{ itemId: service, qty: "10", rateCents: "10000" }] });
  await createPayment(db, co, { customerId: customer, txnDate: "2026-06-15", depositToAccountId: checking, amountCents: 40000, applications: [{ invoiceId: inv, amountCents: 40000 }] });
  await createPayment(db, co, { customerId: customer, txnDate: "2026-08-02", depositToAccountId: checking, amountCents: 60000, applications: [{ invoiceId: inv, amountCents: 60000 }] });
  // $300 rent bill in May, due May 31, paid in July; and a $50 expense paid straight away in May
  bill = await createBill(db, co, { vendorId: vendor, txnDate: "2026-05-01", dueDate: "2026-05-31", lines: [{ kind: "category", accountId: rent, amountCents: 30000 }] });
  await payBills(db, co, { paymentAccountId: checking, txnDate: "2026-07-05", bills: [{ billId: bill, payCents: 30000, creditCents: 0 }] });
  await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-05-20", lines: [{ kind: "category", accountId: rent, amountCents: 5000 }] });
});

describe("cash basis P&L", () => {
  it("counts invoices and bills when paid, in proportion; direct expenses on their own date", async () => {
    expect(net(await profitAndLoss(db, co, "2026-05-01", "2026-05-31"))).toBe(100000 - 30000 - 5000);
    expect(net(await profitAndLoss(db, co, "2026-05-01", "2026-05-31", "cash"))).toBe(-5000);
    expect(net(await profitAndLoss(db, co, "2026-06-01", "2026-06-30", "cash"))).toBe(40000);
    expect(net(await profitAndLoss(db, co, "2026-07-01", "2026-07-31", "cash"))).toBe(-30000);
    expect(net(await profitAndLoss(db, co, "2026-08-01", "2026-08-31", "cash"))).toBe(60000);
    // over the whole year both bases agree once everything is paid
    expect(net(await profitAndLoss(db, co, "2026-01-01", "2026-12-31", "cash"))).toBe(net(await profitAndLoss(db, co, "2026-01-01", "2026-12-31")));
    expect((await profitAndLoss(db, co, "2026-06-01", "2026-06-30", "cash")).subtitle).toMatch(/Cash basis/);
  });
});

describe("general ledger", () => {
  it("opens each account with its balance before the range and runs to the closing balance", async () => {
    const gl = await generalLedger(db, co, { from: "2026-06-01", to: "2026-08-31", fiscalStartMonth: 1 });
    const chk = gl.accounts.find((a) => a.id === checking)!;
    expect(chk.opening_cents).toBe(-5000);
    expect(chk.lines.map((l) => l.balance_cents)).toEqual([35000, 5000, 65000]);
    expect(chk.closing_cents).toBe(65000);
    // one account: transaction detail
    const one = await generalLedger(db, co, { from: "2026-05-01", to: "2026-05-31", accountId: rent, fiscalStartMonth: 1 });
    expect(one.accounts.map((a) => [a.id, a.lines.length, a.closing_cents])).toEqual([[rent, 2, 35000]]);
    // income accounts restart at the fiscal year start
    const nextYear = await generalLedger(db, co, { from: "2027-01-01", to: "2027-01-31", accountId: income, fiscalStartMonth: 1 });
    expect(nextYear.accounts[0].opening_cents).toBe(0);
  });

  it("lists one document's lines in the order they were typed, every time", async () => {
    // eight lines on one invoice, in books of their own; ledger ids are random, so a sort by id would shuffle them
    const own = await createCompany(db, { name: "Line Order Books", timezone: "America/Chicago" });
    const inc = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [own])).rows[0].id;
    const who = await createContact(db, own, { kind: "customer", displayName: "Line Order Co" });
    const item = await createItem(db, own, { name: "Hours", type: "service", unitPriceCents: 100, incomeAccountId: inc });
    const lines = Array.from({ length: 8 }, (_, i) => ({ itemId: item, qty: "1", rateCents: String(100 * (i + 1)), description: `Line ${i + 1}` }));
    await createInvoice(db, own, { customerId: who, txnDate: "2026-09-09", dueDate: "2026-09-09", lines });
    const gl = await generalLedger(db, own, { from: "2026-09-09", to: "2026-09-09", accountId: inc, fiscalStartMonth: 1 });
    expect(gl.accounts[0].lines.map((l) => l.credit_cents)).toEqual([100, 200, 300, 400, 500, 600, 700, 800]);
  });
});

describe("trial balance", () => {
  it("debits equal credits; prior years roll into retained earnings", async () => {
    const tb = await trialBalance(db, co, "2026-12-31", 1);
    expect(tb.debit_cents).toBe(tb.credit_cents);
    expect(tb.rows.some((r) => r.id === income && r.credit_cents === 100000)).toBe(true);
    const next = await trialBalance(db, co, "2027-03-31", 1);
    expect(next.debit_cents).toBe(next.credit_cents);
    expect(next.rows.find((r) => r.label.startsWith("Retained earnings"))!.credit_cents).toBe(65000);
    expect(next.rows.some((r) => r.id === income)).toBe(false);
  });
});

describe("aging", () => {
  it("shows what was open on the date, aged by days past due", async () => {
    const may = await aging(db, co, "ar", "2026-05-31");
    expect(may.contacts[0].docs[0]).toMatchObject({ id: inv, open_cents: 100000, bucket: 0 });
    const july = await aging(db, co, "ar", "2026-07-15");
    expect(july.contacts[0].docs[0]).toMatchObject({ open_cents: 60000, days_late: 44, bucket: 2 });
    expect(july.buckets).toEqual([0, 0, 60000, 0, 0]);
    expect((await aging(db, co, "ar", "2026-09-01")).contacts).toEqual([]);
    const ap = await aging(db, co, "ap", "2026-06-30");
    expect(ap.total_cents).toBe(30000);
    expect(ap.contacts[0].docs[0].bucket).toBe(1);
    expect((await aging(db, co, "ap", "2026-07-05")).total_cents).toBe(0);
  });

  it("another user's books are invisible", async () => {
    const other = asUser(base, await makeUser(base));
    expect((await aging(other, co, "ar", "2026-07-15")).contacts).toEqual([]);
    expect((await generalLedger(other, co, { from: "2026-01-01", to: "2026-12-31", fiscalStartMonth: 1 })).accounts).toEqual([]);
    expect((await trialBalance(other, co, "2026-12-31", 1)).rows).toEqual([]);
  });
});

describe("CSV export", () => {
  it("quotes commas and quotes, keeps negatives as numbers, and defuses formulas", async () => {
    const { toCsv } = await import("@/lib/reports/csv");
    const tb = { asOf: "2026-12-31", rows: [{ id: null, label: '=HYPERLINK("x"), "Bad"', debit_cents: 123456, credit_cents: 0 }], debit_cents: 123456, credit_cents: 0 };
    const out = toCsv("Books, Inc.", "As of 2026-12-31", { kind: "tb", opts: {} as never, tb });
    const lines = out.slice(1).split(String.fromCharCode(13, 10));
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toBe('"Books, Inc."');
    expect(lines[4]).toBe(`"'=HYPERLINK(""x""), ""Bad"""` + ",1234.56,");
    expect(lines[5]).toBe("Total,1234.56,0.00");
    const ag = { kind: "ar" as const, asOf: "2026-12-31", contacts: [{ contact_id: "c", name: "-Neg", buckets: [-500, 0, 0, 0, 0], total_cents: -500, docs: [] }], buckets: [-500, 0, 0, 0, 0], total_cents: -500 };
    const out2 = toCsv("t", "s", { kind: "aging", opts: { detail: false } as never, aging: ag });
    expect(out2).toContain("'-Neg,-5.00,0.00,0.00,0.00,0.00,-5.00");
  });
});

describe("general ledger links", () => {
  it("an account id from other books, or one that doesn't exist, falls back to every account", async () => {
    const gl = await generalLedger(db, co, { from: "2026-05-01", to: "2026-05-31", accountId: "00000000-0000-0000-0000-000000000000", fiscalStartMonth: 1 });
    expect(gl.accounts.length).toBeGreaterThan(1);
  });
});
