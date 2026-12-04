import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { UserError } from "@/lib/services/lists";
import { createCompany } from "@/lib/services/company";
import { closingOverride, createAccount, createTransfer, deleteTransaction, setClosing, voidTransaction } from "@/lib/services/accounting";
import { createExpense } from "@/lib/services/purchases";
import { addFromFeed, importStatement, listFeed, undoLine } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import {
  discardReconciliation, editStatement, finishReconciliation, reconcileAccounts, reconcileHistory, reconcileReport, setCleared,
  startReconciliation, undoReconciliation, workspace,
} from "@/lib/services/reconcile";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string, savings: string, card: string, supplies: string, meals: string;
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const spend = (accountId: string, date: string, cents: number, cat = supplies) => createExpense(db, co, { paymentAccountId: accountId, txnDate: date, lines: [{ kind: "category", accountId: cat, amountCents: cents }] });
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);

beforeAll(async () => {
  process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-rec-"));
  delete process.env.SUPABASE_URL;
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Reconcile Books", timezone: "America/Chicago" });
  checking = await acct("Checking");
  savings = await acct("Savings");
  card = await acct("Business credit card");
  supplies = await acct("Office supplies");
  meals = await acct("Meals");
});

describe("reconcile a bank account (F10)", () => {
  let first: string;
  let e1: string, e2: string, late: string;

  it("starts from a zero beginning balance and lists what's on the statement, nothing after its date", async () => {
    await createTransfer(db, co, { fromAccountId: savings, toAccountId: checking, amountCents: 100000, txnDate: "2026-10-01" });
    e1 = await spend(checking, "2026-10-05", 2500);
    e2 = await spend(checking, "2026-10-20", 4000);
    late = await spend(checking, "2026-11-02", 1000);
    first = await startReconciliation(db, co, { accountId: checking, statementEndDate: "2026-10-31", endingBalanceCents: 93500 });
    const w = (await workspace(db, co, first))!;
    expect(w.beginning_cents).toBe(0);
    expect(w.lines.map((l) => l.cents)).toEqual([100000, -2500, -4000]);
    expect(w.lines.filter((l) => l.out).length).toBe(2);
    expect(w.difference_cents).toBe(93500);
    expect((await reconcileAccounts(db, co)).find((a) => a.account_id === checking)!.in_progress?.id).toBe(first);
  });

  it("refuses a second one on the same account, and a non-bank account", async () => {
    await expect(startReconciliation(db, co, { accountId: checking, statementEndDate: "2026-10-31", endingBalanceCents: 1 })).rejects.toThrow(/already has a reconciliation in progress/);
    await expect(startReconciliation(db, co, { accountId: supplies, statementEndDate: "2026-10-31", endingBalanceCents: 1 })).rejects.toThrow(/bank or credit card/);
  });

  it("ticking moves the difference; finishing with one left is refused", async () => {
    const w0 = (await workspace(db, co, first))!;
    await setCleared(db, co, first, w0.lines.map((l) => l.id).slice(0, 2), true);
    let w = (await workspace(db, co, first))!;
    expect(w).toMatchObject({ cleared_in_cents: 100000, cleared_out_cents: 2500, cleared_balance_cents: 97500, difference_cents: -4000 });
    await expect(finishReconciliation(db, co, first)).rejects.toThrow(/difference is -\$40\.00/);
    await expect(setCleared(db, co, first, [late], true)).rejects.toThrow(/aren't on this statement/);
    await setCleared(db, co, first, [e2], true);
    w = (await workspace(db, co, first))!;
    expect(w.difference_cents).toBe(0);
  });

  it("finishes: the lines are reconciled, can't be changed or voided, and the next one begins at the ending balance", async () => {
    await finishReconciliation(db, co, first);
    await expect(voidTransaction(db, co, e1)).rejects.toThrow(/reconciled/);
    await expect(deleteTransaction(db, co, e2)).rejects.toThrow(/reconciled/);
    const next = await startReconciliation(db, co, { accountId: checking, statementEndDate: "2026-11-30", endingBalanceCents: 92000 });
    const w = (await workspace(db, co, next))!;
    expect(w.beginning_cents).toBe(93500);
    expect(w.lines.map((l) => l.id)).toEqual([late]);
    await expect(startReconciliation(db, co, { accountId: savings, statementEndDate: "2026-10-31", endingBalanceCents: -100000 })).resolves.toBeTruthy();
    // a statement date on or before the last one finished is refused when editing
    await expect(editStatement(db, co, next, { statementEndDate: "2026-10-15", endingBalanceCents: 92000 })).rejects.toThrow(/already reconciled through 2026-10-31/);
    await setCleared(db, co, next, [late], true);
    await expect(finishReconciliation(db, co, next)).rejects.toThrow(/difference is -\$5\.00/);
    // finish with an adjustment: a journal entry for the $5 against Reconciliation differences, reconciled too
    const r = await finishReconciliation(db, co, next, { adjust: true });
    expect(r.adjustmentId).toBeTruthy();
    expect(await trialBalance()).toBe(0);
    const hist = await reconcileHistory(db, co, checking);
    expect(hist.map((h) => [h.statement_end_date, h.adjustment_cents, h.latest])).toEqual([["2026-11-30", -500, true], ["2026-10-31", null, false]]);
    const rep = (await reconcileReport(db, co, next))!;
    expect(rep).toMatchObject({ beginning_cents: 93500, ending_cents: 92000, adjustment_cents: -500 });
    expect(rep.cleared.length).toBe(2);
  });

  it("undo: only the latest; its lines go back to ticked and can be changed again", async () => {
    const [nov, oct] = await reconcileHistory(db, co, checking);
    await expect(undoReconciliation(db, co, oct.id)).rejects.toThrow(/Only the latest/);
    await undoReconciliation(db, co, nov.id);
    await voidTransaction(db, co, late); // no longer reconciled
    const again = await startReconciliation(db, co, { accountId: checking, statementEndDate: "2026-11-30", endingBalanceCents: 93500 });
    const w = (await workspace(db, co, again))!;
    expect(w.beginning_cents).toBe(93500);
    expect(w.lines.find((l) => l.id === nov.adjustment_id)?.cleared).toBe(true); // the adjustment stays, ticked
    await discardReconciliation(db, co, again);
    expect((await reconcileAccounts(db, co)).find((a) => a.account_id === checking)!.in_progress).toBeNull();
    expect((await reconcileHistory(db, co, checking)).find((h) => h.id === nov.id)!.status).toBe("undone");
  });
});

describe("cards, imports and closed periods", () => {
  it("a card is reconciled to what's owed; charges are money out", async () => {
    await spend(card, "2026-10-10", 3000, meals);
    await spend(card, "2026-10-12", 2000, meals);
    await createTransfer(db, co, { fromAccountId: checking, toAccountId: card, amountCents: 1000, txnDate: "2026-10-20" });
    const id = await startReconciliation(db, co, { accountId: card, statementEndDate: "2026-10-31", endingBalanceCents: 4000 });
    const w = (await workspace(db, co, id))!;
    expect(w.lines.map((l) => [l.cents, l.out])).toEqual([[3000, true], [2000, true], [-1000, false]]);
    await setCleared(db, co, id, w.lines.map((l) => l.id), true);
    expect((await workspace(db, co, id))!.difference_cents).toBe(0);
    await finishReconciliation(db, co, id);
  });

  it("lines already tied to the bank's own lines come ticked", async () => {
    const text = "Date,Description,Amount\n12/03/2026,LUNCH,-12.00";
    await importStatement(db, co, { accountId: savings, fileName: "s.csv", text, mapping: guessMapping(parseCsv(text)) });
    const l = (await listFeed(db, co, { accountId: savings, tab: "for_review" })).find((x) => x.description === "LUNCH")!;
    const txn = await addFromFeed(db, co, l.id, { splits: [{ accountId: meals, amountCents: 1200 }] });
    const open = (await reconcileAccounts(db, co)).find((a) => a.account_id === savings)!.in_progress!;
    await discardReconciliation(db, co, open.id);
    const id = await startReconciliation(db, co, { accountId: savings, statementEndDate: "2026-12-31", endingBalanceCents: 0 });
    expect((await workspace(db, co, id))!.lines.find((x) => x.id === txn)?.cleared).toBe(true);
  });

  it("an adjustment in a closed period needs the closing password", async () => {
    await setClosing(db, base, co, { closingDate: "2026-12-31", password: "shut-it" });
    const open = (await reconcileAccounts(db, co)).find((a) => a.account_id === savings)!.in_progress!;
    await expect(finishReconciliation(db, co, open.id, { adjust: true })).rejects.toThrow(/closed period/);
    await finishReconciliation(db, co, open.id, { adjust: true }, await closingOverride(base, co, "shut-it"));
  });

  it("another user sees no reconciliations and can't tick or finish one", async () => {
    const other = asUser(base, await makeUser(base));
    const [h] = await reconcileHistory(db, co);
    expect(await reconcileHistory(other, co)).toEqual([]);
    expect(await reconcileAccounts(other, co)).toEqual([]);
    expect(await workspace(other, co, h.id)).toBeNull();
    await expect(undoReconciliation(other, co, h.id)).rejects.toThrow(/no longer exists/);
  });
});

describe("dates", () => {
  it("the finished date is the company's own day, not UTC's", async () => {
    const [h] = await reconcileHistory(db, co);
    const local = (await db.query<{ d: string }>(`select (now() at time zone 'America/Chicago')::date::text d`)).rows[0].d;
    expect(h.completed_at).toBe(local);
  });
});

describe("an earlier reconciliation's report stays as it was", () => {
  it("BUG-021: lines outstanding then stay listed after a later reconciliation clears them; lines entered later aren't added", async () => {
    const acc = await createAccount(db, co, { name: "History check", accountType: "bank", detailType: "Checking", openingBalanceCents: 10000, openingDate: "2027-01-01" });
    const outstanding = await spend(acc, "2027-01-20", 700);
    const jan = await startReconciliation(db, co, { accountId: acc, statementEndDate: "2027-01-31", endingBalanceCents: 10000 });
    const opening = (await workspace(db, co, jan))!.lines.find((l) => l.cents === 10000)!.id;
    await setCleared(db, co, jan, [opening], true);
    await finishReconciliation(db, co, jan);
    const before = (await reconcileReport(db, co, jan))!;
    expect(before.uncleared.map((l) => l.id)).toEqual([outstanding]);
    // February clears the January cheque; then someone back-dates a line into January
    const feb = await startReconciliation(db, co, { accountId: acc, statementEndDate: "2027-02-28", endingBalanceCents: 9300 });
    await setCleared(db, co, feb, [outstanding], true);
    await finishReconciliation(db, co, feb);
    const late = await spend(acc, "2027-01-25", 100);
    const after = (await reconcileReport(db, co, jan))!;
    expect(after.uncleared.map((l) => l.id)).toEqual([outstanding]);
    expect(after.uncleared.some((l) => l.id === late)).toBe(false);
    expect(after.cleared.map((l) => l.id)).toEqual([opening]);
  });
});

describe("bank feed and reconciled lines", () => {
  it("undoing a bank line whose transaction is reconciled says why, in words", async () => {
    const l = (await listFeed(db, co, { accountId: savings, tab: "categorized" })).find((x) => x.description === "LUNCH")!;
    const err = await undoLine(db, co, l.id, await closingOverride(base, co, "shut-it")).catch((e) => e);
    expect(err).toBeInstanceOf(UserError);
    expect(err.message).toBe("This transaction is reconciled. Undo the reconciliation before changing it.");
  });
});
