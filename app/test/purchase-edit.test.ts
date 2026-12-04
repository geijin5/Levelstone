import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { listAccounts } from "@/lib/services/lists";
import { getTransaction } from "@/lib/services/transactions";
import { closingOverride, setClosing, voidTransaction } from "@/lib/services/accounting";
import { applyVendorCredits, createBill, createExpense, createVendorCredit, payBills, saveVendor, updatePurchase } from "@/lib/services/purchases";
import { addFromFeed, importStatement, listFeed } from "@/lib/services/banking";
import { guessMapping, parseCsv } from "@/lib/banking/parse";
import { finishReconciliation, setCleared, startReconciliation, workspace } from "@/lib/services/reconcile";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string, card: string, rent: string, supplies: string, meals: string, ap: string;
let vendor: string, vendor2: string;
const today = "2026-12-03";
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const cat = (accountId: string, amountCents: number, description?: string) => ({ kind: "category" as const, accountId, amountCents, description });
const balanceOf = async (id: string) => (await listAccounts(db, co)).find((a) => a.id === id)!.balance_cents;
const txn = async (id: string) => (await getTransaction(db, co, id, today))!;
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Edit Books", timezone: "America/Chicago" });
  [checking, card, rent, supplies, meals, ap] = await Promise.all(["Checking", "Business credit card", "Rent", "Office supplies", "Meals", "Accounts payable"].map(acct));
  vendor = await saveVendor(db, co, null, { displayName: "Maple Row Properties" });
  vendor2 = await saveVendor(db, co, null, { displayName: "Ćurić Paper Co." });
});

describe("edit a bill", () => {
  it("rewrites lines, total, dates and A/P in one go", async () => {
    const id = await createBill(db, co, { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-12-01", docNumber: "R-1", lines: [cat(rent, 100000)] });
    await updatePurchase(db, co, id, "bill", { vendorId: vendor2, txnDate: "2026-11-02", dueDate: "2026-12-02", docNumber: "R-1b", privateNote: "fixed", lines: [cat(rent, 90000), cat(supplies, 2500, "keys")] });
    const t = await txn(id);
    expect(t).toMatchObject({ contact: { id: vendor2 }, txn_date: "2026-11-02", due_date: "2026-12-02", doc_number: "R-1b", total_cents: 92500, balance_cents: 92500, private_note: "fixed" });
    expect(t.lines.map((l) => [l.account_id, l.amount_cents, l.description])).toEqual([[rent, 90000, null], [supplies, 2500, "keys"]]);
    expect(await balanceOf(ap)).toBe(92500);
    expect(await trialBalance()).toBe(0);
  });

  it("once partly paid: vendor fixed, total can't go below what's paid, balance follows", async () => {
    const id = await createBill(db, co, { vendorId: vendor, txnDate: "2026-11-05", dueDate: "2026-12-05", lines: [cat(rent, 50000)] });
    await payBills(db, co, { paymentAccountId: checking, txnDate: "2026-11-10", bills: [{ billId: id, payCents: 20000, creditCents: 0 }] });
    await expect(updatePurchase(db, co, id, "bill", { vendorId: vendor2, txnDate: "2026-11-05", dueDate: "2026-12-05", lines: [cat(rent, 50000)] })).rejects.toThrow(/vendor can't change/);
    await expect(updatePurchase(db, co, id, "bill", { vendorId: vendor, txnDate: "2026-11-05", dueDate: "2026-12-05", lines: [cat(rent, 10000)] })).rejects.toThrow(/200\.00 has already been paid/);
    await updatePurchase(db, co, id, "bill", { vendorId: vendor, txnDate: "2026-11-05", dueDate: "2026-12-05", lines: [cat(rent, 20000)] });
    expect(await txn(id)).toMatchObject({ total_cents: 20000, balance_cents: 0, status: "paid" });
    await updatePurchase(db, co, id, "bill", { vendorId: vendor, txnDate: "2026-11-05", dueDate: "2026-12-05", lines: [cat(rent, 30000)] });
    expect(await txn(id)).toMatchObject({ balance_cents: 10000, status: "partial" });
  });

  it("a duplicate bill number from the same vendor is refused, its own number isn't", async () => {
    const a = await createBill(db, co, { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-01", docNumber: "DUP-1", lines: [cat(rent, 100)] });
    const b = await createBill(db, co, { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-01", docNumber: "DUP-2", lines: [cat(rent, 100)] });
    await expect(updatePurchase(db, co, b, "bill", { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-01", docNumber: "DUP-1", lines: [cat(rent, 100)] })).rejects.toThrow(/already entered a bill with this number/);
    await updatePurchase(db, co, a, "bill", { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-01", docNumber: "DUP-1", lines: [cat(rent, 200)] });
  });

  it("a void bill, or the wrong kind, can't be edited", async () => {
    const id = await createBill(db, co, { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-01", lines: [cat(rent, 100)] });
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-01", lines: [cat(rent, 100)] })).rejects.toThrow(/no longer exists/);
    await voidTransaction(db, co, id);
    await expect(updatePurchase(db, co, id, "bill", { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-11-01", lines: [cat(rent, 100)] })).rejects.toThrow(/void/);
  });
});

describe("edit an expense, check or card charge", () => {
  it("moving it from the bank to the card makes it a card charge; a check stays a check with its number", async () => {
    const id = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-20", lines: [cat(meals, 4000)] });
    const bank0 = await balanceOf(checking), card0 = await balanceOf(card);
    await updatePurchase(db, co, id, "expense", { paymentAccountId: card, txnDate: "2026-11-20", lines: [cat(meals, 4500)] });
    expect((await txn(id)).txn_type).toBe("cc_charge");
    expect(await balanceOf(checking)).toBe(bank0 + 4000);
    expect(await balanceOf(card)).toBe(card0 + 4500);
    await updatePurchase(db, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-20", asCheck: true, refNo: "1050", lines: [cat(meals, 4500)] });
    expect(await txn(id)).toMatchObject({ txn_type: "check", doc_number: "1050" });
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: card, txnDate: "2026-11-20", asCheck: true, lines: [cat(meals, 1)] })).rejects.toThrow(/Checks come from a bank/);
    expect(await trialBalance()).toBe(0);
  });

  it("filed from a bank line: categories can change, the amount and account can't", async () => {
    const text = "Date,Description,Amount\n11/25/2026,TAXI,-23.00";
    await importStatement(db, co, { accountId: checking, fileName: "t.csv", text, mapping: guessMapping(parseCsv(text)) });
    const line = (await listFeed(db, co, { accountId: checking, tab: "for_review" })).find((l) => l.description === "TAXI")!;
    const id = await addFromFeed(db, co, line.id, { splits: [{ accountId: meals, amountCents: 2300 }] });
    await updatePurchase(db, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-25", lines: [cat(supplies, 1300), cat(meals, 1000)] });
    expect((await txn(id)).lines.length).toBe(2);
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-25", lines: [cat(meals, 2400)] })).rejects.toThrow(/follow the bank/);
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: card, txnDate: "2026-11-25", lines: [cat(meals, 2300)] })).rejects.toThrow(/follow the bank/);
  });

  it("reconciled: categories and notes can change; the date and amount can't", async () => {
    const id = await createExpense(db, co, { paymentAccountId: card, txnDate: "2026-11-15", lines: [cat(meals, 1500)] });
    const rec = await startReconciliation(db, co, { accountId: card, statementEndDate: "2026-11-30", endingBalanceCents: 0 });
    const w = (await workspace(db, co, rec))!;
    await setCleared(db, co, rec, w.lines.map((l) => l.id), true);
    await finishReconciliation(db, co, rec, { adjust: true });
    await updatePurchase(db, co, id, "expense", { paymentAccountId: card, txnDate: "2026-11-15", privateNote: "client lunch", lines: [cat(supplies, 1500)] });
    expect((await txn(id)).lines[0].account_id).toBe(supplies);
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: card, txnDate: "2026-11-16", lines: [cat(supplies, 1500)] })).rejects.toThrow(/reconciled, so its date, amount and account can't change/);
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: card, txnDate: "2026-11-15", lines: [cat(supplies, 1600)] })).rejects.toThrow(/reconciled/);
  });

  it("a closed period needs the closing password, for the old date and for the new", async () => {
    const id = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-10-10", lines: [cat(meals, 700)] });
    await setClosing(db, base, co, { closingDate: "2026-10-31", password: "shut-it" });
    await expect(updatePurchase(db, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-10", lines: [cat(meals, 700)] })).rejects.toThrow(/closed period/);
    const later = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-11", lines: [cat(meals, 800)] });
    await expect(updatePurchase(db, co, later, "expense", { paymentAccountId: checking, txnDate: "2026-10-11", lines: [cat(meals, 800)] })).rejects.toThrow(/closed period/);
    await updatePurchase(db, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-10", lines: [cat(meals, 700)] }, await closingOverride(base, co, "shut-it"));
    expect((await txn(id)).txn_date).toBe("2026-11-10");
  });
});

describe("edit a vendor credit", () => {
  it("can't drop below what's been used, or change vendor once used", async () => {
    const vendor3 = await saveVendor(db, co, null, { displayName: "Northwind Office Rentals" });
    const credit = await createVendorCredit(db, co, { vendorId: vendor3, txnDate: "2026-11-12", lines: [cat(supplies, 3000)] });
    const bill = await createBill(db, co, { vendorId: vendor3, txnDate: "2026-11-12", dueDate: "2026-12-12", lines: [cat(supplies, 1000)] });
    await applyVendorCredits(db, co, vendor3);
    expect((await txn(bill)).balance_cents).toBe(0);
    await expect(updatePurchase(db, co, credit, "vendor_credit", { vendorId: vendor3, txnDate: "2026-11-12", lines: [cat(supplies, 500)] })).rejects.toThrow(/10\.00 has already been used against bills/);
    await expect(updatePurchase(db, co, credit, "vendor_credit", { vendorId: vendor, txnDate: "2026-11-12", lines: [cat(supplies, 3000)] })).rejects.toThrow(/vendor can't change/);
    await updatePurchase(db, co, credit, "vendor_credit", { vendorId: vendor3, txnDate: "2026-11-12", lines: [cat(supplies, 1000)] });
    expect(await txn(credit)).toMatchObject({ total_cents: 1000, balance_cents: 0, status: "closed" });
    expect(await trialBalance()).toBe(0);
  });
});

describe("another user", () => {
  it("can't edit what they can't see", async () => {
    const id = await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-21", lines: [cat(meals, 100)] });
    const other = asUser(base, await makeUser(base));
    await expect(updatePurchase(other, co, id, "expense", { paymentAccountId: checking, txnDate: "2026-11-21", lines: [cat(meals, 999)] })).rejects.toThrow();
    expect((await txn(id)).total_cents).toBe(100);
  });
});
