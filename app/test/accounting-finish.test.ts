import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany, STARTER_ACCOUNTS } from "@/lib/services/company";
import { CHART_KINDS, CHART_KIND_KEYS } from "@/lib/starter-charts";
import { accountRegister, closingOverride, createJournalEntry, setClosing } from "@/lib/services/accounting";
import { getCustomer, saveCustomer, saveItem } from "@/lib/services/sales";
import { createExpense, saveVendor } from "@/lib/services/purchases";
import { customerOpeningBalance, vendorOpeningBalance } from "@/lib/services/opening-balances";
import { registerEdits, saveRegisterRow } from "@/lib/services/register-edit";
import { createInvoice } from "@/lib/services/transactions";
import { aging } from "@/lib/services/report-detail";
import { STALE_MESSAGE } from "@/lib/services/stale";

// /replica-build, accounting finishing: starter charts by kind of business, opening balances for
// customers and vendors, and register rows edited in place.
let base: BaseDb;
let db: Db;
let co: string;
const today = "2026-12-04";
const acct = async (name: string, company = co) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [company, name])).rows[0].id;
const balanceOf = async (id: string) => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where account_id = $1`, [id])).rows[0].d);
const trial = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const version = async (id: string) => Number((await db.query<{ v: number }>(`select version v from transactions where id = $1`, [id])).rows[0].v);

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Finish Ledger", timezone: "America/Chicago" });
});

describe("starter chart by kind of business", () => {
  it("each kind adds its own accounts on top of the basics, with no clashing names or numbers", async () => {
    for (const k of CHART_KIND_KEYS) {
      const all = [...STARTER_ACCOUNTS, ...CHART_KINDS[k].accounts];
      expect(new Set(all.map((a) => a.name.toLowerCase())).size, k).toBe(all.length);
      expect(new Set(all.map((a) => a.number)).size, k).toBe(all.length);
    }
  });

  it("a café gets food and drink accounts; the industry defaults to the kind's name", async () => {
    const u = asUser(base, await makeUser(base));
    const id = await createCompany(u, { name: "Corner Café", timezone: "America/Denver", chart: "food" });
    const names = (await u.query<{ name: string }>(`select name from accounts where company_id = $1`, [id])).rows.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["Food sales", "Drink costs", "Tips owed to staff", "Checking", "Opening balance equity"]));
    expect(names).toHaveLength(STARTER_ACCOUNTS.length + CHART_KINDS.food.accounts.length);
    expect((await u.query<{ industry: string }>(`select industry from companies where id = $1`, [id])).rows[0].industry).toBe("Restaurant, café or catering");
  });

  it("general business keeps the basic chart and whatever industry was typed", async () => {
    const u = asUser(base, await makeUser(base));
    const id = await createCompany(u, { name: "Plain Co", timezone: "America/Denver", industry: "Bookbinding" });
    expect(Number((await u.query<{ n: number }>(`select count(*)::int n from accounts where company_id = $1`, [id])).rows[0].n)).toBe(STARTER_ACCOUNTS.length);
    expect((await u.query<{ industry: string }>(`select industry from companies where id = $1`, [id])).rows[0].industry).toBe("Bookbinding");
  });
});

describe("customer and vendor opening balances", () => {
  it("a new customer's opening balance is an open invoice against Opening balance equity, outside this year's income", async () => {
    const before = await balanceOf(await acct("Opening balance equity"));
    const { cid, inv } = await db.transaction(async (tx) => {
      const cid = await saveCustomer(tx, co, null, { displayName: "Owes From Before" });
      const inv = await customerOpeningBalance(tx, co, cid, { amountCents: 123456, asOf: "2026-01-01" });
      return { cid, inv: inv! };
    });
    const t = (await db.query<{ txn_type: string; status: string; balance_cents: string; txn_date: string; details: { opening_balance?: boolean } }>(
      `select txn_type, status, balance_cents, txn_date::text, details from transactions where id = $1`, [inv])).rows[0];
    expect(t).toMatchObject({ txn_type: "invoice", status: "open", txn_date: "2026-01-01", details: { opening_balance: true } });
    expect(Number(t.balance_cents)).toBe(123456);
    expect((await getCustomer(db, co, cid, today))?.open_cents).toBe(123456);
    expect(await balanceOf(await acct("Opening balance equity"))).toBe(before - 123456);
    expect(await balanceOf(await acct("Service income"))).toBe(0); // not this year's income
    const ag = await aging(db, co, "ar", today);
    expect(JSON.stringify(ag)).toContain("Owes From Before");
    expect(await trial()).toBe(0);
  });

  it("a second customer reuses the one opening-balance service instead of making another", async () => {
    const n = await db.transaction(async (tx) => {
      const cid = await saveCustomer(tx, co, null, { displayName: "Also Owes" });
      await customerOpeningBalance(tx, co, cid, { amountCents: 500, asOf: "2026-01-01" });
      return Number((await tx.query<{ n: number }>(`select count(*)::int n from items where company_id = $1 and lower(name) like 'opening balance%'`, [co])).rows[0].n);
    });
    expect(n).toBe(1);
  });

  it("a new vendor's opening balance is an open bill; AP goes up, Opening balance equity down", async () => {
    const obe = await acct("Opening balance equity");
    const before = await balanceOf(obe);
    const bill = await db.transaction(async (tx) => {
      const vid = await saveVendor(tx, co, null, { displayName: "Owed From Before" });
      return (await vendorOpeningBalance(tx, co, vid, { amountCents: 9900, asOf: "2026-01-01" }))!;
    });
    const t = (await db.query<{ txn_type: string; balance_cents: string }>(`select txn_type, balance_cents from transactions where id = $1`, [bill])).rows[0];
    expect(t.txn_type).toBe("bill");
    expect(Number(t.balance_cents)).toBe(9900);
    expect(await balanceOf(obe)).toBe(before + 9900);
    expect(await balanceOf(await acct("Accounts payable"))).toBeLessThanOrEqual(-9900);
    expect(await trial()).toBe(0);
  });

  it("nothing entered means no invoice; a bad amount saves nothing at all", async () => {
    expect(await db.transaction((tx) => customerOpeningBalance(tx, co, "00000000-0000-0000-0000-000000000000", null))).toBeNull();
    await expect(db.transaction(async (tx) => {
      const cid = await saveCustomer(tx, co, null, { displayName: "Never Saved" });
      await customerOpeningBalance(tx, co, cid, { amountCents: -5, asOf: "2026-01-01" });
    })).rejects.toThrow(/above zero/);
    expect((await db.query(`select 1 from contacts where display_name = 'Never Saved'`)).rows).toHaveLength(0);
  });
});

describe("register rows edited in place", () => {
  it("adding rows to Checking: a category makes an expense or money in by the column; another bank makes a transfer", async () => {
    const checking = await acct("Checking");
    const [rent, savings, interest] = [await acct("Rent"), await acct("Savings"), await acct("Interest earned")];
    const out = await saveRegisterRow(db, co, checking, null, { date: "2026-11-01", otherAccountId: rent, memo: "November", decreaseCents: 120000 });
    const inn = await saveRegisterRow(db, co, checking, null, { date: "2026-11-02", otherAccountId: interest, increaseCents: 312 });
    const tr = await saveRegisterRow(db, co, checking, null, { date: "2026-11-03", otherAccountId: savings, decreaseCents: 50000 });
    const types = (await db.query<{ id: string; txn_type: string }>(`select id, txn_type from transactions where id = any($1::uuid[])`, [[out, inn, tr]])).rows;
    expect(Object.fromEntries(types.map((t) => [t.id, t.txn_type]))).toEqual({ [out]: "expense", [inn]: "deposit", [tr]: "transfer" });
    expect(await balanceOf(rent)).toBe(120000);
    expect(await balanceOf(savings)).toBe(50000);
    expect(await trial()).toBe(0);
    const reg = (await accountRegister(db, co, checking))!;
    expect(reg.rows.find((r) => r.transaction_id === out)).toMatchObject({ decrease_cents: 120000, memo: "November" });
  });

  it("on a card, the Charges column is an expense and Payments is money in", async () => {
    const card = await acct("Business credit card");
    const travel = await acct("Travel");
    const charge = await saveRegisterRow(db, co, card, null, { date: "2026-11-05", otherAccountId: travel, increaseCents: 4500 });
    const refund = await saveRegisterRow(db, co, card, null, { date: "2026-11-06", otherAccountId: travel, decreaseCents: 1000 });
    const types = (await db.query<{ id: string; txn_type: string }>(`select id, txn_type from transactions where id = any($1::uuid[])`, [[charge, refund]])).rows;
    expect(Object.fromEntries(types.map((t) => [t.id, t.txn_type]))).toEqual({ [charge]: "cc_charge", [refund]: "cc_credit" });
    expect(await balanceOf(travel)).toBe(3500);
  });

  it("only rows with one other account are editable in place", async () => {
    const checking = await acct("Checking");
    const [rent, utilities] = [await acct("Rent"), await acct("Utilities")];
    const split = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-07", lines: [
      { kind: "category", accountId: rent, amountCents: 100 }, { kind: "category", accountId: utilities, amountCents: 200 }] });
    const single = await saveRegisterRow(db, co, checking, null, { date: "2026-11-07", otherAccountId: utilities, decreaseCents: 700 });
    const cust = await saveCustomer(db, co, null, { displayName: "Register Customer" });
    const item = await saveItem(db, co, null, { itemType: "service", name: "Register work", unitPriceCents: "100", incomeAccountId: await acct("Service income") });
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: today, lines: [{ itemId: item, qty: "1", rateCents: "100" }] });
    const e = await registerEdits(db, co, checking, [split, single, inv]);
    expect(Object.keys(e)).toEqual([single]);
    expect(e[single]).toMatchObject({ kind: "expense", otherAccountId: utilities, amountCents: 700, debit: false });
  });

  it("editing an expense row changes its account, amount, name and memo; an old version is refused", async () => {
    const checking = await acct("Checking");
    const [rent, office] = [await acct("Rent"), await acct("Office supplies")];
    const vendor = await saveVendor(db, co, null, { displayName: "Paper Shop" });
    const id = await saveRegisterRow(db, co, checking, null, { date: "2026-11-10", otherAccountId: rent, decreaseCents: 1000 });
    const v = await version(id);
    const officeBefore = await balanceOf(office);
    await saveRegisterRow(db, co, checking, id, { date: "2026-11-11", refNo: "1042", payeeId: vendor, otherAccountId: office, memo: "Paper", decreaseCents: 2500 }, undefined, v);
    expect(await balanceOf(office)).toBe(officeBefore + 2500);
    const t = (await db.query<{ txn_date: string; doc_number: string; contact_id: string; private_note: string; total_cents: string }>(
      `select txn_date::text, doc_number, contact_id, private_note, total_cents from transactions where id = $1`, [id])).rows[0];
    expect(t).toMatchObject({ txn_date: "2026-11-11", doc_number: "1042", contact_id: vendor, private_note: "Paper" });
    expect(Number(t.total_cents)).toBe(2500);
    await expect(saveRegisterRow(db, co, checking, id, { date: "2026-11-11", otherAccountId: rent, decreaseCents: 1 }, undefined, v)).rejects.toThrow(STALE_MESSAGE);
    // an expense can't become money in from the register
    await expect(saveRegisterRow(db, co, checking, id, { date: "2026-11-11", otherAccountId: office, increaseCents: 2500 }, undefined, v + 1)).rejects.toThrow(/money out of Checking/);
    expect(await trial()).toBe(0);
  });

  it("a transfer edited from either side can change direction; amounts in both columns are refused", async () => {
    const [checking, savings] = [await acct("Checking"), await acct("Savings")];
    const id = await saveRegisterRow(db, co, checking, null, { date: "2026-11-12", otherAccountId: savings, decreaseCents: 3000 });
    const e = (await registerEdits(db, co, savings, [id]))[id];
    expect(e).toMatchObject({ kind: "transfer", otherAccountId: checking, debit: true });
    const sBefore = await balanceOf(savings);
    await saveRegisterRow(db, co, savings, id, { date: "2026-11-12", otherAccountId: checking, decreaseCents: 3000 }, undefined, e.version);
    expect(await balanceOf(savings)).toBe(sBefore - 6000);
    const t = (await db.query<{ account_id: string; to_account_id: string }>(`select account_id, to_account_id from transactions where id = $1`, [id])).rows[0];
    expect(t).toEqual({ account_id: savings, to_account_id: checking });
    await expect(saveRegisterRow(db, co, savings, id, { date: "2026-11-12", otherAccountId: checking, decreaseCents: 1, increaseCents: 1 })).rejects.toThrow(/one column/);
  });

  it("a two-line journal entry edits in place and keeps its header memo", async () => {
    const [equipment, loan] = [await acct("Equipment"), await acct("Loan payable")];
    const je = await createJournalEntry(db, co, { txnDate: "2026-11-15", memo: "Bought a press on credit", lines: [
      { accountId: equipment, debitCents: 80000, description: "Press" }, { accountId: loan, creditCents: 80000 }] });
    const e = (await registerEdits(db, co, equipment, [je]))[je];
    expect(e).toMatchObject({ kind: "journal", otherAccountId: loan, amountCents: 80000, debit: true, memo: "Press" });
    await saveRegisterRow(db, co, equipment, je, { date: "2026-11-16", otherAccountId: loan, memo: "Press, used", increaseCents: 75000 }, undefined, e.version);
    expect(await balanceOf(equipment)).toBe(75000);
    expect(await balanceOf(loan)).toBe(-75000);
    expect((await db.query<{ private_note: string }>(`select private_note from transactions where id = $1`, [je])).rows[0].private_note).toBe("Bought a press on credit");
  });

  it("adding outside bank and card registers is refused; so are A/R and A/P as the other account", async () => {
    const [equipment, checking, ar] = [await acct("Equipment"), await acct("Checking"), await acct("Accounts receivable")];
    await expect(saveRegisterRow(db, co, equipment, null, { date: today, otherAccountId: checking, increaseCents: 100 })).rejects.toThrow(/journal entry/);
    await expect(saveRegisterRow(db, co, checking, null, { date: today, otherAccountId: ar, increaseCents: 100 })).rejects.toThrow(/invoice, bill or payment/);
    await expect(saveRegisterRow(db, co, checking, null, { date: today, otherAccountId: checking, increaseCents: 100 })).rejects.toThrow(/different account/);
  });

  it("a row dated in a closed period needs the closing password", async () => {
    const [checking, rent] = [await acct("Checking"), await acct("Rent")];
    await setClosing(db, base, co, { closingDate: "2026-06-30", password: "close-it-up" });
    await expect(saveRegisterRow(db, co, checking, null, { date: "2026-06-01", otherAccountId: rent, decreaseCents: 100 })).rejects.toThrow(/closed period/);
    const id = await saveRegisterRow(db, co, checking, null, { date: "2026-06-01", otherAccountId: rent, decreaseCents: 100 }, await closingOverride(base, co, "close-it-up"));
    expect(id).toBeTruthy();
    await setClosing(db, base, co, { closingDate: null });
  });
});
