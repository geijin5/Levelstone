import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany, systemAccountId } from "@/lib/services/company";
import { listAccounts } from "@/lib/services/lists";
import { getTransaction } from "@/lib/services/transactions";
import { deleteTransaction, voidTransaction } from "@/lib/services/accounting";
import { saveItem } from "@/lib/services/sales";
import {
  applyVendorCredits, createBill, createExpense, createVendorCredit, getVendor, listExpenses, listVendors, openBills, payBills, postPurchase,
  saveVendor, setVendorActive, vendorCredits,
} from "@/lib/services/purchases";
import { decryptField } from "@/lib/crypto/secrets";
import { balanceSheet, profitAndLoss } from "@/lib/services/reports";

let base: BaseDb;
let db: Db;
let co: string;
let ap: string;
let checking: string;
let card: string;
let rent: string;
let supplies: string;
let ar: string;
let vendor: string;
let vendor2: string;
const today = "2026-12-03";

const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const balanceOf = async (acct: string) => (await listAccounts(db, co)).find((a) => a.id === acct)!.balance_cents;
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const cat = (accountId: string, amountCents: number, description?: string) => ({ kind: "category" as const, accountId, amountCents, description });
const bal = async (id: string) => (await getTransaction(db, co, id, today))!;

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Purchase Books", timezone: "America/Chicago" });
  ap = await systemAccountId(db, co, "accounts_payable");
  ar = await systemAccountId(db, co, "accounts_receivable");
  checking = await acct("Checking");
  card = await acct("Business credit card");
  rent = await acct("Rent");
  supplies = await acct("Office supplies");
});

describe("vendors (S28 S29)", () => {
  it("saves a vendor with an encrypted, masked tax ID; refuses a duplicate name", async () => {
    vendor = await saveVendor(db, co, null, { displayName: "Ćurić Paper Co. 📄", emails: "ap@paper.example", track1099: true, taxId: "12-3456789", accountNo: "C-1042" });
    const raw = (await db.query<{ tax_id: string }>(`select tax_id from contacts where id = $1`, [vendor])).rows[0].tax_id;
    expect(raw).toMatch(/^v1:/);
    expect(raw).not.toContain("3456789");
    expect(decryptField(raw)).toBe("12-3456789");
    const v = await getVendor(db, co, vendor, today);
    expect(v?.tax_id_masked).toBe("•••••6789");
    expect(v?.account_no).toBe("C-1042");
    expect(JSON.stringify(v)).not.toContain("3456789");
    // saving without a new tax ID keeps the old one
    await saveVendor(db, co, vendor, { displayName: "Ćurić Paper Co. 📄", track1099: true, phone: "512-555-0101" });
    expect((await getVendor(db, co, vendor, today))?.tax_id_masked).toBe("•••••6789");
    await expect(saveVendor(db, co, null, { displayName: "ćurić paper co. 📄" })).rejects.toThrow(/already has that display name/);
    await expect(saveVendor(db, co, null, { displayName: "X", taxId: "12-ABC" })).rejects.toThrow(/Digits/);
    vendor2 = await saveVendor(db, co, null, { displayName: "Landlord LLC" });
    expect((await listVendors(db, co, { today })).map((x) => x.display_name)).toEqual(["Ćurić Paper Co. 📄", "Landlord LLC"]);
  });
});

describe("posting", () => {
  it("postPurchase debits lines and credits the source; reverse flips; negative lines post the other way", () => {
    const e = postPurchase({ creditAccountId: "ap", contactId: null, lines: [
      { lineNo: 1, kind: "category", accountId: "rent", itemId: null, description: null, qty: null, rate: null, amountCents: 1000 },
      { lineNo: 2, kind: "category", accountId: "disc", itemId: null, description: null, qty: null, rate: null, amountCents: -100 },
    ] });
    expect(e.map((x) => [x.accountId, x.debitCents, x.creditCents])).toEqual([["ap", 0, 900], ["rent", 1000, 0], ["disc", 0, 100]]);
    const r = postPurchase({ creditAccountId: "ap", contactId: null, reverse: true, lines: [{ lineNo: 1, kind: "category", accountId: "rent", itemId: null, description: null, qty: null, rate: null, amountCents: 500 }] });
    expect(r.map((x) => [x.accountId, x.debitCents, x.creditCents])).toEqual([["ap", 500, 0], ["rent", 0, 500]]);
  });
});

describe("bill (S30) and expense (S32)", () => {
  it("a bill raises A/P and the expense; a duplicate bill number from the same vendor is refused", async () => {
    const bill = await createBill(db, co, { vendorId: vendor, txnDate: "2026-11-01", dueDate: "2026-12-01", docNumber: "INV-77", lines: [cat(supplies, 12_000, "Paper"), cat(rent, 30_000)] });
    expect((await bal(bill)).balance_cents).toBe(42_000);
    expect(await balanceOf(ap)).toBe(42_000);
    expect(await trialBalance()).toBe(0);
    await expect(createBill(db, co, { vendorId: vendor, txnDate: today, dueDate: today, docNumber: "INV-77", lines: [cat(rent, 100)] })).rejects.toThrow(/already entered a bill with this number/);
    // the same number from another vendor is fine
    await createBill(db, co, { vendorId: vendor2, txnDate: today, dueDate: "2027-01-02", docNumber: "INV-77", lines: [cat(rent, 150_000)] });
    expect(await getVendor(db, co, vendor, today)).toMatchObject({ open_cents: 42_000, overdue_cents: 42_000 });
  });

  it("refuses A/R or A/P as a category, a due date before the bill, a zero total, and an item without an expense account", async () => {
    await expect(createBill(db, co, { vendorId: vendor, txnDate: today, dueDate: today, lines: [cat(ar, 100)] })).rejects.toThrow(/can't be used as a category/);
    await expect(createBill(db, co, { vendorId: vendor, txnDate: today, dueDate: "2026-01-01", lines: [cat(rent, 100)] })).rejects.toThrow(/due date/);
    await expect(createBill(db, co, { vendorId: vendor, txnDate: today, dueDate: today, lines: [cat(rent, 100), cat(supplies, -100)] })).rejects.toThrow(/above zero/);
    const income = await acct("Service income");
    const sellOnly = await saveItem(db, co, null, { itemType: "service", name: "Sell only", incomeAccountId: income });
    await expect(createBill(db, co, { vendorId: vendor, txnDate: today, dueDate: today, lines: [{ kind: "item", itemId: sellOnly, qty: "1", rateCents: "100" }] })).rejects.toThrow(/no expense account/);
  });

  it("item lines use the item's expense account and qty × rate", async () => {
    const paper = await saveItem(db, co, null, { itemType: "non_inventory", name: "Paper ream", purchaseCostCents: "649", expenseAccountId: supplies });
    const before = await balanceOf(supplies);
    const id = await createExpense(db, co, { payeeId: vendor, paymentAccountId: checking, txnDate: today, lines: [{ kind: "item", itemId: paper, qty: "3", rateCents: "649.5" }] });
    expect((await bal(id)).total_cents).toBe(1949); // 3 × 6.495 = 19.485 → 19.49
    expect(await balanceOf(supplies)).toBe(before + 1949);
  });

  it("expense from checking, card charge from the card; a check must come from a bank account", async () => {
    const bank0 = await balanceOf(checking);
    const e = await createExpense(db, co, { paymentAccountId: checking, txnDate: today, asCheck: true, refNo: "1201", lines: [cat(supplies, 2_500, "Toner")] });
    expect((await bal(e)).txn_type).toBe("check");
    expect(await balanceOf(checking)).toBe(bank0 - 2_500);
    const c = await createExpense(db, co, { paymentAccountId: card, txnDate: today, lines: [cat(supplies, 4_000)] });
    expect((await bal(c)).txn_type).toBe("cc_charge");
    expect(await balanceOf(card)).toBe(4_000); // what you owe on the card
    await expect(createExpense(db, co, { paymentAccountId: card, txnDate: today, asCheck: true, lines: [cat(supplies, 1)] })).rejects.toThrow(/Checks come from a bank/);
    await expect(createExpense(db, co, { paymentAccountId: rent, txnDate: today, lines: [cat(supplies, 1)] })).rejects.toThrow(/bank account or credit card/);
    expect(await trialBalance()).toBe(0);
  });
});

describe("vendor credit (S33) and pay bills (S31)", () => {
  it("pays two bills from two vendors: one payment each, credit used first, balances follow", async () => {
    const credit = await createVendorCredit(db, co, { vendorId: vendor, txnDate: today, lines: [cat(supplies, 2_000, "Returned paper")] });
    expect(await vendorCredits(db, co)).toEqual({ [vendor]: 2_000 });
    const open = await openBills(db, co, today);
    const b1 = open.find((b) => b.vendor_id === vendor)!;
    const b2 = open.find((b) => b.vendor_id === vendor2)!;
    const bank0 = await balanceOf(checking);
    const made = await payBills(db, co, {
      paymentAccountId: checking, txnDate: today, startingCheckNo: "5001",
      bills: [{ billId: b1.id, payCents: 40_000, creditCents: 2_000 }, { billId: b2.id, payCents: 50_000, creditCents: 0 }],
    });
    expect(made).toHaveLength(2);
    expect((await bal(b1.id))).toMatchObject({ balance_cents: 0, status: "paid" });
    expect((await bal(b2.id))).toMatchObject({ balance_cents: 100_000, status: "partial" });
    expect((await bal(credit))).toMatchObject({ balance_cents: 0, status: "closed" });
    expect(await balanceOf(checking)).toBe(bank0 - 90_000);
    const nums = (await Promise.all(made.map(bal))).map((p) => p.doc_number).sort();
    expect(nums).toEqual(["5001", "5002"]);
    expect(await trialBalance()).toBe(0);
  });

  it("refuses paying more than is left, using credit the vendor doesn't have, and a payment dated before the bill", async () => {
    const b2 = (await openBills(db, co, today, vendor2))[0];
    await expect(payBills(db, co, { paymentAccountId: checking, txnDate: today, bills: [{ billId: b2.id, payCents: 100_001, creditCents: 0 }] })).rejects.toThrow(/only has \$1000\.00 left/);
    await expect(payBills(db, co, { paymentAccountId: checking, txnDate: today, bills: [{ billId: b2.id, payCents: 0, creditCents: 1 }] })).rejects.toThrow(/more credit/);
    await expect(payBills(db, co, { paymentAccountId: checking, txnDate: "2026-12-01", bills: [{ billId: b2.id, payCents: 1, creditCents: 0 }] })).rejects.toThrow(/before the bills/);
    await expect(payBills(db, co, { paymentAccountId: checking, txnDate: today, bills: [{ billId: b2.id, payCents: 0, creditCents: 0 }] })).rejects.toThrow(/Enter an amount/);
  });

  it("a bill with a payment can't be voided; voiding the payment reopens the bill", async () => {
    const b2 = (await openBills(db, co, today, vendor2))[0];
    await expect(voidTransaction(db, co, b2.id)).rejects.toThrow(/Payments or credits are applied/);
    const pay = (await listExpenses(db, co, { today, type: "bill_payment", vendorId: vendor2 }))[0];
    await voidTransaction(db, co, pay.id);
    expect((await bal(b2.id))).toMatchObject({ balance_cents: 150_000, status: "open" });
    expect(await trialBalance()).toBe(0);
  });

  it("Apply credit outside Pay bills; voiding the credit gives the bill its balance back", async () => {
    const b2 = (await openBills(db, co, today, vendor2))[0];
    const credit = await createVendorCredit(db, co, { vendorId: vendor2, txnDate: today, lines: [cat(rent, 10_000)] });
    await applyVendorCredits(db, co, vendor2);
    expect((await bal(b2.id)).balance_cents).toBe(140_000);
    await voidTransaction(db, co, credit);
    expect((await bal(b2.id)).balance_cents).toBe(150_000);
  });

  it("an inactive vendor must not be owed anything; delete removes a paid-off expense from the books", async () => {
    await expect(setVendorActive(db, co, vendor2, false)).rejects.toThrow(/still owe/);
    await setVendorActive(db, co, vendor, false);
    expect((await listVendors(db, co, { today })).map((v) => v.display_name)).toEqual(["Landlord LLC"]);
    const e = await createExpense(db, co, { paymentAccountId: checking, txnDate: today, lines: [cat(rent, 777)] });
    await deleteTransaction(db, co, e);
    expect(await getTransaction(db, co, e, today)).toBeNull();
    expect(await trialBalance()).toBe(0);
  });

  it("lists: filters by type and status; the split column says (split)", async () => {
    const bills = await listExpenses(db, co, { today, type: "bill" });
    expect(bills.every((b) => b.txn_type === "bill")).toBe(true);
    expect(bills.find((b) => b.doc_number === "INV-77" && b.contact_id === vendor)?.category).toBe("(split)");
    const open = await listExpenses(db, co, { today, status: "open" });
    expect(open.every((b) => b.txn_type === "bill" && b.balance_cents > 0)).toBe(true);
    const spent = await listExpenses(db, co, { today, type: "expense" });
    expect(new Set(spent.map((x) => x.txn_type))).toEqual(new Set(["expense", "check", "cc_charge"]));
  });
});

describe("reports see purchases (F11 with M4)", () => {
  it("a bill and an expense are expenses on the P&L; open bills are Accounts payable on the balance sheet", async () => {
    const before = await profitAndLoss(db, co, "2026-01-01", "2026-12-31");
    const bsBefore = await balanceSheet(db, co, "2026-12-31", 1);
    const v = await saveVendor(db, co, null, { displayName: `Report Vendor ${Date.now()}` });
    await createBill(db, co, { vendorId: v, txnDate: "2026-11-10", dueDate: "2026-12-10", lines: [cat(rent, 70000)] });
    await createExpense(db, co, { paymentAccountId: checking, txnDate: "2026-11-11", lines: [cat(supplies, 1500)] });
    const after = await profitAndLoss(db, co, "2026-01-01", "2026-12-31");
    expect(before.netIncome - after.netIncome).toBe(71500);
    const bs = await balanceSheet(db, co, "2026-12-31", 1);
    expect(bs.totals.liabilities - bsBefore.totals.liabilities).toBe(70000);
    expect(bs.totals.assets).toBe(bs.totals.liabilities + bs.totals.equity);
  });
});
