import { beforeEach, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createAccount, createJournalEntry, voidTransaction } from "@/lib/services/accounting";
import { addFromFeed, importStatement } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import { connectSquare, syncSquare } from "@/lib/services/square-feed";
import { squarePayouts } from "@/lib/services/square-payouts";
import { createLoan, deleteLoan, loansView, loanSuggestions, planRepayments, principalShare, recordLoanDeposit, recordRepayments, setLoanOwed, type Loan } from "@/lib/services/loans";
import type { SquareApi, SquarePayment, SquarePayout, SquarePayoutEntry } from "@/lib/banking/square";

const usd = (amount: number) => ({ amount, currency: "USD" });
const TODAY = "2026-11-30";
let base: BaseDb, db: Db, co: string, square: string, checking: string, conn: string;
let data: { payments: SquarePayment[]; payouts: SquarePayout[]; entries: Record<string, SquarePayoutEntry[]> };
const api: SquareApi = {
  authorizeUrl: () => "", exchange: async () => ({ access: "t", refresh: null, expiresAt: null, merchantId: `M-${co}` }), refresh: async () => ({ access: "t", refresh: null, expiresAt: null }),
  revoke: async () => {}, merchant: async () => ({ id: "M", name: "Shop", currency: "USD" }), locations: async () => [{ id: "L1", name: "Shop" }],
  payments: async () => data.payments, refunds: async () => [], payouts: async () => data.payouts, payoutEntries: async (_t, id) => data.entries[id] ?? [],
};
const total = async (name: string) => Number((await db.query<{ n: string }>(`select coalesce(sum(e.debit_cents - e.credit_cents), 0) as n from ledger_entries e join accounts a on a.id = e.account_id where a.company_id = $1 and a.name = $2`, [co, name])).rows[0].n);
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
/** a day's sale of `cents`, paid out the next day less what Square kept */
function day(date: string, cents: number, kept: number) {
  const id = date.replace(/-/g, "");
  data.payments.push({ id: `s${id}`, created_at: `${date}T18:00:00Z`, status: "COMPLETED", source_type: "CARD", total_money: usd(cents) });
  data.payouts.push({ id: `P${id}`, created_at: `${date}T23:00:00Z`, arrival_date: date, status: "PAID", amount_money: usd(cents - kept) });
  data.entries[`P${id}`] = [{ id: `c${id}`, type: "CHARGE", net_amount_money: usd(cents), type_charge_details: { payment_id: `s${id}` } }];
  if (kept) data.entries[`P${id}`].push({ id: `k${id}`, type: kept > 0 ? "SQUARE_CAPITAL_PAYMENT" : "SQUARE_CAPITAL_REVERSED_PAYMENT", net_amount_money: usd(-kept) });
}
const sync = () => syncSquare(base, conn, api, new Date("2026-11-30T12:00:00Z"));
const deposit = async (amount = "1000.00") => {
  const text = `Date,Description,Amount\n2026-10-01,SQUARE LOAN,${amount}\n`;
  await importStatement(db, co, { accountId: checking, fileName: `loan-${amount}.csv`, text, mapping: guessMapping(parseCsv(text)) });
};
const loan = { principalCents: 100000, feeCents: 13000, startDate: "2026-10-01" };

beforeEach(async () => {
  data = { payments: [], payouts: [], entries: {} };
  base ??= await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Loans", timezone: "America/Denver" });
  checking = await createAccount(db, co, { name: "Main checking", accountType: "bank", detailType: "checking" });
  conn = await connectSquare(base, db, co, "c", { startDate: "2026-09-01", target: "new", connectionId: null }, api);
  square = await acct("Square");
});

describe("splitting a repayment", () => {
  it("is in proportion, and the last one finishes both exactly", () => {
    expect(principalShare(1130, 100000, 113000)).toBe(1000);
    expect(principalShare(113000, 100000, 113000)).toBe(100000);
    let p = 100000, owed = 113000, fee = 0;
    while (owed > 0) { const c = Math.min(777, owed), x = principalShare(c, p, owed); p -= x; owed -= c; fee += c - x; expect(p).toBeGreaterThanOrEqual(0); }
    expect([p, fee]).toEqual([0, 13000]);
  });

  it("goes to the oldest loan still owed, and never past what's owed", () => {
    const mk = (id: string, startDate: string, principal: number): Loan => ({ id, startDate, principal, fee: 0, accountId: "a", fromAccountId: "sq", fromAccount: "Square", recordedThrough: null, principalPaid: 0, feePaid: 0, owed: principal, repayments: [], deposit: { state: "missing" } });
    const pay = (id: string, date: string, cents: number) => ({ id, accountId: "sq", date, cents });
    const loans = [mk("one", "2026-01-01", 500), mk("two", "2026-02-01", 1000)];
    const p = planRepayments(loans, [pay("a", "2025-12-30", 50), pay("b", "2026-01-10", 300), pay("c", "2026-02-10", 400), pay("d", "2026-02-20", 5000), pay("e", "2026-02-25", -100)]);
    expect(p.entries.map((e) => [e.loanId, e.month, e.principal])).toEqual([["one", "2026-01", 300], ["one", "2026-02", 200], ["two", "2026-02", 100]]);
    expect(p.unplaced).toEqual({ cents: 5050, from: "2025-12-30", to: "2026-02-20" });
  });
});

describe("a Square loan, start to finish", () => {
  it("reads what Square kept, files the deposit as borrowed, records the repayments once and ends on zero", async () => {
    await deposit();
    const line = (await db.query<{ id: string }>(`select f.id from bank_feed_txns f where f.company_id = $1 and f.description = 'SQUARE LOAN'`, [co])).rows[0].id;
    await addFromFeed(db, co, line, { splits: [{ accountId: await acct("Product sales"), amountCents: 100000 }] }); // the usual mistake
    day("2026-09-15", 5000, 0); day("2026-10-05", 50000, 11300); day("2026-10-20", 60000, 22600); day("2026-11-10", 90000, 33900);
    await sync();
    for (const r of (await db.query<{ id: string; amount_cents: string; external_id: string }>(`select id, amount_cents, external_id from bank_feed_txns where company_id = $1 and external_id like 'square:%'`, [co])).rows) {
      await addFromFeed(db, co, r.id, { splits: [{ accountId: r.external_id.startsWith("square:po:") ? checking : await acct("Product sales"), amountCents: Math.abs(Number(r.amount_cents)) }] });
    }
    expect((await squarePayouts(db, co))[0].payouts.find((p) => p.date === "2026-10-05")).toMatchObject({ loan: 11300, other: 0 });
    expect(await total("Square")).toBe(67800);

    expect(await loansView(db, co)).toMatchObject({ loans: [], unread: 0, plan: { entries: [], unplaced: { cents: 67800, from: "2026-10-05", to: "2026-11-10" } } });
    expect(await loanSuggestions(db, co)).toMatchObject([{ date: "2026-10-01", cents: 100000, account: "Main checking" }]);
    const id = await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    expect(await loanSuggestions(db, co)).toEqual([]);
    await expect(createLoan(db, co, { ...loan, fromAccountId: square }, TODAY)).rejects.toThrow(/already here/);

    let v = await loansView(db, co);
    expect(v.loans[0]).toMatchObject({ owed: 113000, deposit: { state: "found", line: { filedTo: "Product sales" } } });
    expect(v.plan.entries.map((e) => [e.month, e.date, e.principal, e.fee])).toEqual([["2026-10", "2026-10-20", 30000, 3900], ["2026-11", "2026-11-10", 30000, 3900]]);

    const sales = await total("Product sales");
    await recordLoanDeposit(db, co, id);
    expect(await total("Product sales")).toBe(sales + 100000); // no longer income
    expect(await recordRepayments(db, co)).toEqual({ entries: 2, cents: 67800 });
    await expect(recordRepayments(db, co)).rejects.toThrow(/no new repayments/);
    expect([await total("Square"), await total("Square Loan"), await total("Square Loan fees")]).toEqual([0, -40000, 7800]);
    v = await loansView(db, co);
    expect(v).toMatchObject({ mismatch: null, plan: { entries: [] }, loans: [{ owed: 45200, principalPaid: 60000, feePaid: 7800, deposit: { state: "recorded" } }] });

    // reading Square again doesn't bring them back; the rest pays it off to the cent
    day("2026-11-20", 90000, 45200);
    await sync();
    expect((await loansView(db, co)).plan.entries).toMatchObject([{ month: "2026-11", principal: 40000, fee: 5200 }]);
    await recordRepayments(db, co);
    expect((await loansView(db, co)).loans[0]).toMatchObject({ owed: 0, principalPaid: 100000, feePaid: 13000 });
    expect(await total("Square Loan")).toBe(0);
  });

  it("offers a month again when its entry is voided", async () => {
    day("2026-10-05", 50000, 11300);
    await sync();
    await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    await recordRepayments(db, co);
    const [r] = (await loansView(db, co)).loans[0].repayments;
    await voidTransaction(db, co, r.transactionId);
    expect(await loansView(db, co)).toMatchObject({ loans: [{ owed: 113000, repayments: [] }], plan: { entries: [{ principal: 10000, fee: 1300 }] } });
  });

  it("gives back what a refund returned", async () => {
    day("2026-10-05", 50000, 11300); day("2026-10-06", 1000, -1130);
    await sync();
    await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    expect((await loansView(db, co)).plan.entries).toMatchObject([{ principal: 9000, fee: 1170 }]);
  });

  it("reads payouts again that were read before loan repayments were noted", async () => {
    day("2026-10-05", 50000, 11300);
    await sync();
    await base.query(`update bank_feed_txns set payout_loan_cents = null where company_id = $1`, [co]);
    expect((await loansView(db, co)).unread).toBe(1);
    data.payouts = []; // long past the week each sync looks back
    await sync();
    expect(await loansView(db, co)).toMatchObject({ unread: 0, plan: { unplaced: { cents: 11300 } } });
  });
});

describe("what's already in the books", () => {
  it("counts repayments the clean-up script or a person recorded, and doesn't offer them again", async () => {
    day("2026-10-05", 50000, 11300); day("2026-10-20", 60000, 22600); day("2026-11-10", 90000, 33900);
    await sync();
    const first = await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    const liability = await acct("Square Loan");
    await deleteLoan(db, co, first);
    await createJournalEntry(db, co, { txnDate: "2026-10-01", lines: [{ accountId: checking, debitCents: 100000 }, { accountId: liability, creditCents: 100000 }] });
    await createJournalEntry(db, co, { txnDate: "2026-10-31", memo: "Square Loan repayment, kept from card sales, 2026-10", lines: [{ accountId: liability, debitCents: 33900 }, { accountId: square, creditCents: 33900 }] });
    await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    const v = await loansView(db, co);
    expect(v.loans[0]).toMatchObject({ recordedThrough: "2026-10-31", principalPaid: 33900, feePaid: 0, owed: 79100, deposit: { state: "recorded" } });
    expect(v.mismatch).toBeNull();
    // the fee is made up over what's left, so it still ends on zero
    expect(v.plan.entries).toMatchObject([{ month: "2026-11", date: "2026-11-10" }]);
    expect(v.plan.entries[0].principal + v.plan.entries[0].fee).toBe(33900);
  });

  it("can be set to the balance Square shows, either way, without counting those payouts again", async () => {
    day("2026-10-05", 50000, 11300);
    await sync();
    const id = await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    await setLoanOwed(db, co, id, { owedCents: 56500, date: "2026-11-01" }, TODAY);
    let v = await loansView(db, co);
    expect(v).toMatchObject({ loans: [{ owed: 56500, principalPaid: 50000, feePaid: 6500 }], plan: { entries: [] } });
    await setLoanOwed(db, co, id, { owedCents: 79100, date: "2026-11-02" }, TODAY);
    v = await loansView(db, co);
    expect(v.loans[0]).toMatchObject({ owed: 79100, principalPaid: 30000, feePaid: 3900 });
    await expect(setLoanOwed(db, co, id, { owedCents: 79100, date: "2026-11-03" }, TODAY)).rejects.toThrow(/already say/);
    await expect(setLoanOwed(db, co, id, { owedCents: 1, date: "2026-10-15" }, TODAY)).rejects.toThrow(/already recorded/);
    await expect(setLoanOwed(db, co, id, { owedCents: 999999, date: "2026-11-03" }, TODAY)).rejects.toThrow(/more than the loan/);
  });

  it("refuses nonsense, and other people's loans", async () => {
    await expect(createLoan(db, co, { ...loan, feeCents: 113000, fromAccountId: square }, TODAY)).rejects.toMatchObject({ field: "feeCents" });
    await expect(createLoan(db, co, { ...loan, startDate: "2027-01-01", fromAccountId: square }, TODAY)).rejects.toMatchObject({ field: "startDate" });
    await expect(createLoan(db, co, { ...loan, fromAccountId: await acct("Product sales") }, TODAY)).rejects.toMatchObject({ field: "fromAccountId" });
    const id = await createLoan(db, co, { ...loan, fromAccountId: square }, TODAY);
    const them = asUser(base, await makeUser(base));
    const theirs = await createCompany(them, { name: "Other", timezone: "America/Denver" });
    expect((await them.query(`select * from loans`)).rows).toEqual([]);
    await expect(setLoanOwed(them, theirs, id, { owedCents: 0, date: TODAY }, TODAY)).rejects.toThrow(/no longer here/);
    await expect(deleteLoan(them, co, id)).rejects.toThrow(/no longer here/);
  });
});
