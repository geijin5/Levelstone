import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment, getTransaction } from "@/lib/services/transactions";
import {
  closingOverride, createJournalEntry, createTransfer, setClosing, updateJournalEntry, updateTransfer, voidTransaction,
} from "@/lib/services/accounting";
import { updateMoneyIn } from "@/lib/services/purchases";
import { updateDeposit } from "@/lib/services/payment-edit";
import { addFromFeed, importStatement, listFeed } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import { finishReconciliation, setCleared, startReconciliation, workspace } from "@/lib/services/reconcile";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string, savings: string, card: string, rent: string, supplies: string, meals: string, income: string, ar: string, uf: string;
let customer: string, service: string;
const today = "2026-12-03";
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const txn = async (id: string) => (await getTransaction(db, co, id, today))!;
const ledger = async (id: string) => (await db.query<{ account_id: string; d: string; c: string }>(
  `select account_id, debit_cents::text as d, credit_cents::text as c from ledger_entries where transaction_id = $1 order by account_id, debit_cents`, [id],
)).rows.map((r) => [r.account_id, Number(r.d), Number(r.c)]);
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const dr = (accountId: string, debitCents: number, more: object = {}) => ({ accountId, debitCents, ...more });
const cr = (accountId: string, creditCents: number, more: object = {}) => ({ accountId, creditCents, ...more });
const cat = (accountId: string, amountCents: number, description?: string) => ({ kind: "category" as const, accountId, amountCents, description });
async function bankLine(accountId: string, row: string) {
  const text = `Date,Description,Amount\n${row}`;
  await importStatement(db, co, { accountId, fileName: "s.csv", text, mapping: guessMapping(parseCsv(text)) });
  const desc = row.split(",")[1];
  return (await listFeed(db, co, { accountId, tab: "for_review" })).find((l) => l.description === desc)!;
}
async function reconcileAll(accountId: string, endDate: string) {
  const rec = await startReconciliation(db, co, { accountId, statementEndDate: endDate, endingBalanceCents: 0 });
  const w = (await workspace(db, co, rec))!;
  await setCleared(db, co, rec, w.lines.map((l) => l.id), true);
  await finishReconciliation(db, co, rec, { adjust: true });
}

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Journal Edit Books", timezone: "America/Chicago" });
  [checking, savings, card, rent, supplies, meals, income, ar, uf] = await Promise.all(
    ["Checking", "Savings", "Business credit card", "Rent", "Office supplies", "Meals", "Service income", "Accounts receivable", "Payments to deposit"].map(acct),
  );
  customer = await createContact(db, co, { kind: "customer", displayName: "Harbor Dental" });
  service = await createItem(db, co, { name: "Cleaning", type: "service", unitPriceCents: 1200, incomeAccountId: income });
});

describe("edit a journal entry", () => {
  it("rewrites lines, date, number and memo; the entry stays balanced and keeps its number when none is typed", async () => {
    const id = await createJournalEntry(db, co, { txnDate: "2026-11-02", memo: "accrue rent", lines: [dr(rent, 50000), cr(checking, 50000)] });
    const no = (await txn(id)).doc_number;
    await updateJournalEntry(db, co, id, { txnDate: "2026-11-03", memo: "split it", isAdjusting: true, lines: [dr(rent, 30000), dr(supplies, 25000, { description: "toner" }), cr(checking, 55000)] });
    const t = await txn(id);
    expect(t).toMatchObject({ txn_date: "2026-11-03", doc_number: no, total_cents: 55000, private_note: "split it" });
    expect(await ledger(id)).toEqual(expect.arrayContaining([[rent, 30000, 0], [supplies, 25000, 0], [checking, 0, 55000]]));
    expect((await ledger(id)).length).toBe(3);
    expect(await trialBalance()).toBe(0);
  });

  it("refuses what a new entry refuses: unbalanced, one line, A/R without a name, someone else's account", async () => {
    const id = await createJournalEntry(db, co, { txnDate: "2026-11-04", lines: [dr(meals, 1000), cr(checking, 1000)] });
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-11-04", lines: [dr(meals, 1000), cr(checking, 900)] })).rejects.toThrow(/off by 1\.00/);
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-11-04", lines: [dr(meals, 1000)] })).rejects.toThrow(/at least two lines/);
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-11-04", lines: [dr(ar, 1000), cr(income, 1000)] })).rejects.toThrow(/need a name/);
    await updateJournalEntry(db, co, id, { txnDate: "2026-11-04", lines: [dr(ar, 1000, { contactId: customer }), cr(income, 1000)] });
    const other = asUser(base, await makeUser(base));
    const theirs = await createCompany(other, { name: "Other Books", timezone: "America/Chicago" });
    const theirCash = (await other.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [theirs])).rows[0].id;
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-11-04", lines: [dr(meals, 1000), cr(theirCash, 1000)] })).rejects.toThrow(/choose an account/);
    await expect(updateJournalEntry(other, theirs, id, { txnDate: "2026-11-04", lines: [dr(theirCash, 1), cr(theirCash, 1)] })).rejects.toThrow(/no longer exists/);
  });

  it("void can't be changed", async () => {
    const id = await createJournalEntry(db, co, { txnDate: "2026-11-05", lines: [dr(meals, 500), cr(checking, 500)] });
    await voidTransaction(db, co, id);
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-11-05", lines: [dr(meals, 600), cr(checking, 600)] })).rejects.toThrow(/void/);
  });

  it("reconciled on a bank: its lines on that bank and its date stay; the other side can be re-split", async () => {
    const id = await createJournalEntry(db, co, { txnDate: "2026-10-20", lines: [dr(meals, 4000), cr(savings, 4000)] });
    await reconcileAll(savings, "2026-10-31");
    await updateJournalEntry(db, co, id, { txnDate: "2026-10-20", lines: [dr(meals, 1500), dr(supplies, 2500), cr(savings, 4000)] });
    expect((await ledger(id)).length).toBe(3);
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-10-20", lines: [dr(meals, 4000), cr(checking, 4000)] })).rejects.toThrow(/lines on Savings must still come to 40\.00 in credits, because it's reconciled/);
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-10-21", lines: [dr(meals, 4000), cr(savings, 4000)] })).rejects.toThrow(/reconciled, so its date stays/);
  });

  it("matched to a bank line: the lines on that account keep their amount", async () => {
    const line = await bankLine(checking, "11/12/2026,OWNER TOP-UP,250.00");
    const id = await addFromFeed(db, co, line.id, { splits: [{ accountId: savings, amountCents: 25000 }] });
    // that made a transfer; journal entries come from matching, so make one and match a fresh line to it
    expect((await txn(id)).txn_type).toBe("transfer");
    const je = await createJournalEntry(db, co, { txnDate: "2026-11-13", lines: [dr(checking, 7000), cr(income, 7000)] });
    const l2 = await bankLine(checking, "11/13/2026,CASH SALE,70.00");
    const { matchFromFeed } = await import("@/lib/services/banking");
    await matchFromFeed(db, co, l2.id, { transactionIds: [je] });
    await updateJournalEntry(db, co, je, { txnDate: "2026-11-14", lines: [dr(checking, 7000), cr(income, 5000), cr(meals, 2000)] });
    await expect(updateJournalEntry(db, co, je, { txnDate: "2026-11-14", lines: [dr(checking, 7500), cr(income, 7500)] })).rejects.toThrow(/Checking must still come to 70\.00 in debits, because it matches a line/);
  });

  it("a closed period needs the closing password", async () => {
    const id = await createJournalEntry(db, co, { txnDate: "2026-09-10", lines: [dr(meals, 300), cr(checking, 300)] });
    await setClosing(db, base, co, { closingDate: "2026-09-30", password: "shut-it" });
    await expect(updateJournalEntry(db, co, id, { txnDate: "2026-11-10", lines: [dr(meals, 300), cr(checking, 300)] })).rejects.toThrow(/closed period/);
    await updateJournalEntry(db, co, id, { txnDate: "2026-11-10", lines: [dr(meals, 300), cr(checking, 300)] }, await closingOverride(base, co, "shut-it"));
    expect((await txn(id)).txn_date).toBe("2026-11-10");
    await setClosing(db, base, co, { closingDate: null });
  });
});

describe("edit a transfer", () => {
  it("changes amount, accounts, date and memo", async () => {
    const id = await createTransfer(db, co, { fromAccountId: checking, toAccountId: savings, amountCents: 10000, txnDate: "2026-11-20" });
    await updateTransfer(db, co, id, { fromAccountId: savings, toAccountId: card, amountCents: 12500, txnDate: "2026-11-21", memo: "pay the card" });
    expect(await txn(id)).toMatchObject({ txn_date: "2026-11-21", total_cents: 12500, private_note: "pay the card" });
    expect(await ledger(id)).toEqual(expect.arrayContaining([[card, 12500, 0], [savings, 0, 12500]]));
    await expect(updateTransfer(db, co, id, { fromAccountId: card, toAccountId: card, amountCents: 1, txnDate: "2026-11-21" })).rejects.toThrow(/two different accounts/);
    await expect(updateTransfer(db, co, id, { fromAccountId: rent, toAccountId: card, amountCents: 1, txnDate: "2026-11-21" })).rejects.toThrow(/bank, card, asset/);
    expect(await trialBalance()).toBe(0);
  });

  it("a save from an out-of-date form is refused (BUG-027): someone else's change isn't quietly undone", async () => {
    const id = await createTransfer(db, co, { fromAccountId: checking, toAccountId: savings, amountCents: 2000, txnDate: "2026-11-27", memo: "start" });
    const opened = (await txn(id)).version;
    // tab one saves first
    await updateTransfer(db, co, id, { fromAccountId: checking, toAccountId: savings, amountCents: 2000, txnDate: "2026-11-27", memo: "tab one" }, undefined, opened);
    // tab two still has the version it opened
    await expect(updateTransfer(db, co, id, { fromAccountId: checking, toAccountId: savings, amountCents: 2500, txnDate: "2026-11-27", memo: "start" }, undefined, opened)).rejects.toThrow(/changed since you opened it/);
    expect(await txn(id)).toMatchObject({ total_cents: 2000, private_note: "tab one", version: opened + 1 });
    // the same check guards every edit service; one more kind for good measure
    const je = await createJournalEntry(db, co, { txnDate: "2026-11-27", lines: [dr(meals, 100), cr(checking, 100)] });
    const v = (await txn(je)).version;
    await updateJournalEntry(db, co, je, { txnDate: "2026-11-27", lines: [dr(meals, 200), cr(checking, 200)] }, undefined, v);
    await expect(updateJournalEntry(db, co, je, { txnDate: "2026-11-27", lines: [dr(meals, 300), cr(checking, 300)] }, undefined, v)).rejects.toThrow(/changed since you opened it/);
  });

  it("from a bank line: the amount and that bank's side stay; the other account and date can change", async () => {
    const line = await bankLine(checking, "11/22/2026,MOVE TO SAVINGS,-300.00");
    const id = await addFromFeed(db, co, line.id, { splits: [{ accountId: savings, amountCents: 30000 }] });
    await updateTransfer(db, co, id, { fromAccountId: checking, toAccountId: card, amountCents: 30000, txnDate: "2026-11-23" });
    expect((await txn(id)).txn_date).toBe("2026-11-23");
    await expect(updateTransfer(db, co, id, { fromAccountId: checking, toAccountId: card, amountCents: 31000, txnDate: "2026-11-23" })).rejects.toThrow(/came from a line on your Checking statement/);
    await expect(updateTransfer(db, co, id, { fromAccountId: savings, toAccountId: card, amountCents: 30000, txnDate: "2026-11-23" })).rejects.toThrow(/Checking side stay/);
  });
});

describe("edit money in from a bank line", () => {
  it("a card credit: re-split by category and payee; the total follows the bank line", async () => {
    const line = await bankLine(card, "11/24/2026,REFUND OFFICE DEPOT,40.00");
    const id = await addFromFeed(db, co, line.id, { splits: [{ accountId: supplies, amountCents: 4000 }] });
    expect((await txn(id)).txn_type).toBe("cc_credit");
    await updateMoneyIn(db, co, id, { payeeId: customer, txnDate: "2026-11-24", privateNote: "two returns", lines: [cat(supplies, 2500), cat(meals, 1500, "lunch")] });
    const t = await txn(id);
    expect(t).toMatchObject({ total_cents: 4000, private_note: "two returns", contact: { id: customer } });
    expect(await ledger(id)).toEqual(expect.arrayContaining([[card, 4000, 0], [supplies, 0, 2500], [meals, 0, 1500]]));
    await expect(updateMoneyIn(db, co, id, { txnDate: "2026-11-24", lines: [cat(supplies, 4100)] })).rejects.toThrow(/must add up to 40\.00, the amount on the bank line/);
    expect(await trialBalance()).toBe(0);
  });

  it("a bank deposit split by category: edited by category, and the payment-deposit editor won't touch it", async () => {
    const line = await bankLine(checking, "11/25/2026,INTEREST,12.00");
    const id = await addFromFeed(db, co, line.id, { splits: [{ accountId: income, amountCents: 1200 }] });
    expect((await txn(id)).txn_type).toBe("deposit");
    // a waiting payment of the same amount must not be able to replace the categories
    const inv = await createInvoice(db, co, { customerId: customer, txnDate: "2026-11-01", dueDate: "2026-11-30", lines: [{ itemId: service, qty: "1", rateCents: "1200" }] });
    const p = await createPayment(db, co, { customerId: customer, txnDate: "2026-11-25", depositToAccountId: uf, amountCents: 1200, applications: [{ invoiceId: inv, amountCents: 1200 }] });
    await expect(updateDeposit(db, co, id, { accountId: checking, txnDate: "2026-11-25", itemIds: [p] })).rejects.toThrow(/split by category, not made of payments/);
    await updateMoneyIn(db, co, id, { txnDate: "2026-11-25", lines: [cat(income, 1000), cat(savings, 200, "round-up")] });
    expect(await ledger(id)).toEqual(expect.arrayContaining([[checking, 1200, 0], [income, 0, 1000], [savings, 0, 200]]));
    await expect(updateMoneyIn(db, co, id, { txnDate: "2026-11-25", lines: [{ kind: "item", itemId: service, qty: "1", rateCents: "1200" }] })).rejects.toThrow(/by category only/);
  });

  it("an expense or a payment deposit isn't money in from a bank line", async () => {
    const t = await createTransfer(db, co, { fromAccountId: checking, toAccountId: savings, amountCents: 100, txnDate: "2026-11-26" });
    await expect(updateMoneyIn(db, co, t, { txnDate: "2026-11-26", lines: [cat(income, 100)] })).rejects.toThrow(/no longer exists/);
  });
});
