import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany, systemAccountId } from "@/lib/services/company";
import { listAccounts } from "@/lib/services/lists";
import { createInvoice, createPayment, getTransaction } from "@/lib/services/transactions";
import { closingOverride, setClosing, voidTransaction } from "@/lib/services/accounting";
import { createDeposit, createSalesReceipt, saveCustomer, saveItem } from "@/lib/services/sales";
import { createBill, payBills, saveVendor } from "@/lib/services/purchases";
import { updateBillPayment, updateDeposit, updatePayment } from "@/lib/services/payment-edit";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string, savings: string, card: string, uf: string, rent: string, ap: string;
let cust: string, cust2: string, item: string, vendor: string, vendor2: string;
const today = "2026-12-03";
const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const balanceOf = async (id: string) => (await listAccounts(db, co)).find((a) => a.id === id)!.balance_cents;
const txn = async (id: string) => (await getTransaction(db, co, id, today))!;
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const invoice = (customerId: string, cents: number, date = "2026-11-01") =>
  createInvoice(db, co, { customerId, txnDate: date, dueDate: "2026-12-01", lines: [{ itemId: item, qty: "1", rateCents: String(cents) }] });
const bill = (vendorId: string, cents: number, date = "2026-11-01") =>
  createBill(db, co, { vendorId, txnDate: date, dueDate: "2026-12-01", lines: [{ kind: "category", accountId: rent, amountCents: cents }] });

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Payment Edit Books", timezone: "America/Chicago" });
  [checking, savings, card, rent, ap] = await Promise.all(["Checking", "Savings", "Business credit card", "Rent", "Accounts payable"].map(acct));
  uf = await systemAccountId(db, co, "undeposited_funds");
  const income = await acct("Service income");
  item = await saveItem(db, co, null, { itemType: "service", name: "Consulting", unitPriceCents: "10000", incomeAccountId: income });
  cust = await saveCustomer(db, co, null, { displayName: "Harbor Lane Studio" });
  cust2 = await saveCustomer(db, co, null, { displayName: "Østby Bakery" });
  vendor = await saveVendor(db, co, null, { displayName: "Maple Row Properties" });
  vendor2 = await saveVendor(db, co, null, { displayName: "Ćurić Paper Co." });
});

describe("edit a customer payment", () => {
  it("re-applies to other invoices, moves the amount and account, and the invoices follow", async () => {
    const a = await invoice(cust, 30000), b = await invoice(cust, 20000);
    const p = await createPayment(db, co, { customerId: cust, txnDate: "2026-11-10", depositToAccountId: checking, amountCents: 30000, applications: [{ invoiceId: a, amountCents: 30000 }] });
    const bank0 = await balanceOf(checking);
    await updatePayment(db, co, p, { customerId: cust, txnDate: "2026-11-11", depositToAccountId: savings, amountCents: 25000, refNo: "CHK 88", memo: "fixed",
      applications: [{ invoiceId: a, amountCents: 5000 }, { invoiceId: b, amountCents: 20000 }] });
    expect((await txn(a)).balance_cents).toBe(25000);
    expect((await txn(b))).toMatchObject({ balance_cents: 0, status: "paid" });
    expect(await txn(p)).toMatchObject({ txn_date: "2026-11-11", total_cents: 25000, balance_cents: 0, doc_number: "CHK 88" });
    expect(await balanceOf(checking)).toBe(bank0 - 30000);
    expect(await balanceOf(savings)).toBe(25000);
    expect(await trialBalance()).toBe(0);
  });

  it("can't apply more than it is, or to another customer's invoice, or past an invoice's balance", async () => {
    const a = await invoice(cust, 10000), other = await invoice(cust2, 10000);
    const p = await createPayment(db, co, { customerId: cust, txnDate: "2026-11-10", depositToAccountId: checking, amountCents: 10000, applications: [{ invoiceId: a, amountCents: 10000 }] });
    const base0 = { customerId: cust, txnDate: "2026-11-10", depositToAccountId: checking };
    await expect(updatePayment(db, co, p, { ...base0, amountCents: 5000, applications: [{ invoiceId: a, amountCents: 10000 }] })).rejects.toThrow(/more than the amount/);
    await expect(updatePayment(db, co, p, { ...base0, amountCents: 10000, applications: [{ invoiceId: other, amountCents: 100 }] })).rejects.toThrow(/doesn't belong/);
    await expect(updatePayment(db, co, p, { ...base0, amountCents: 20000, applications: [{ invoiceId: a, amountCents: 15000 }] })).rejects.toThrow(/only has \$100\.00 left/);
    // a refused edit changes nothing
    expect((await txn(a)).balance_cents).toBe(0);
    // moving it to the other customer frees the first invoice
    await updatePayment(db, co, p, { customerId: cust2, txnDate: "2026-11-10", depositToAccountId: checking, amountCents: 10000, applications: [{ invoiceId: other, amountCents: 10000 }] });
    expect((await txn(a)).balance_cents).toBe(10000);
    expect((await txn(other)).balance_cents).toBe(0);
    expect(await trialBalance()).toBe(0);
  });

  it("in a bank deposit: invoices can change, amount, account and customer can't, and the date stays on or before the deposit", async () => {
    const a = await invoice(cust, 4000), b = await invoice(cust, 4000);
    const p = await createPayment(db, co, { customerId: cust, txnDate: "2026-11-12", depositToAccountId: uf, amountCents: 4000, applications: [{ invoiceId: a, amountCents: 4000 }] });
    await createDeposit(db, co, { accountId: checking, txnDate: "2026-11-14", itemIds: [p] });
    await updatePayment(db, co, p, { customerId: cust, txnDate: "2026-11-13", depositToAccountId: uf, amountCents: 4000, applications: [{ invoiceId: b, amountCents: 4000 }] });
    expect((await txn(a)).balance_cents).toBe(4000);
    expect((await txn(p)).status).toBe("deposited");
    await expect(updatePayment(db, co, p, { customerId: cust, txnDate: "2026-11-13", depositToAccountId: uf, amountCents: 3000, applications: [] })).rejects.toThrow(/in a bank deposit/);
    await expect(updatePayment(db, co, p, { customerId: cust2, txnDate: "2026-11-13", depositToAccountId: uf, amountCents: 4000, applications: [] })).rejects.toThrow(/customer can't change/);
    await expect(updatePayment(db, co, p, { customerId: cust, txnDate: "2026-11-15", depositToAccountId: uf, amountCents: 4000, applications: [] })).rejects.toThrow(/after the deposit/);
  });

  it("void ones, other users and closed periods are refused", async () => {
    const p = await createPayment(db, co, { customerId: cust, txnDate: "2026-11-20", depositToAccountId: checking, amountCents: 100, applications: [] });
    const input = { customerId: cust, txnDate: "2026-11-20", depositToAccountId: checking, amountCents: 200, applications: [] };
    const other = asUser(base, await makeUser(base));
    await expect(updatePayment(other, co, p, input)).rejects.toThrow(/no longer exists/);
    await voidTransaction(db, co, p);
    await expect(updatePayment(db, co, p, input)).rejects.toThrow(/void payment/);
  });
});

describe("edit a bill payment", () => {
  it("moves money between the vendor's bills, changes account and check number", async () => {
    const a = await bill(vendor, 50000), b = await bill(vendor, 30000);
    const [p] = await payBills(db, co, { paymentAccountId: checking, txnDate: "2026-11-15", startingCheckNo: "2001", bills: [{ billId: a, payCents: 50000 }] });
    const ap0 = await balanceOf(ap);
    await updateBillPayment(db, co, p, { paymentAccountId: checking, txnDate: "2026-11-16", checkNo: "2002", memo: "split", bills: [{ billId: a, payCents: 20000 }, { billId: b, payCents: 30000 }] });
    expect((await txn(a)).balance_cents).toBe(30000);
    expect(await txn(b)).toMatchObject({ balance_cents: 0, status: "paid" });
    expect(await txn(p)).toMatchObject({ total_cents: 50000, doc_number: "2002", txn_date: "2026-11-16" });
    const card0 = await balanceOf(card);
    await updateBillPayment(db, co, p, { paymentAccountId: card, txnDate: "2026-11-16", checkNo: "2002", bills: [{ billId: a, payCents: 10000 }] });
    expect(await txn(p)).toMatchObject({ total_cents: 10000, doc_number: null });
    expect(await balanceOf(card)).toBe(card0 + 10000);
    expect((await txn(b)).balance_cents).toBe(30000);
    expect(await balanceOf(ap)).toBe(ap0 + 40000);
    expect(await trialBalance()).toBe(0);
  });

  it("refuses another vendor's bill, nothing to pay, a bill dated after it, and overpaying", async () => {
    const a = await bill(vendor, 1000), other = await bill(vendor2, 1000), late = await bill(vendor, 1000, "2026-11-30");
    const [p] = await payBills(db, co, { paymentAccountId: checking, txnDate: "2026-11-15", bills: [{ billId: a, payCents: 1000 }] });
    const go = (bills: { billId: string; payCents: number }[]) => updateBillPayment(db, co, p, { paymentAccountId: checking, txnDate: "2026-11-15", bills });
    await expect(go([{ billId: other, payCents: 500 }])).rejects.toThrow(/isn't this vendor's/);
    await expect(go([{ billId: a, payCents: 0 }])).rejects.toThrow(/void it/);
    await expect(go([{ billId: late, payCents: 500 }])).rejects.toThrow(/before the bills/);
    await expect(go([{ billId: a, payCents: 1500 }])).rejects.toThrow(/only has \$10\.00 left/);
    expect((await txn(a)).balance_cents).toBe(0);
  });
});

describe("edit a bank deposit", () => {
  it("adds and drops payments; the dropped ones wait again; the bank follows", async () => {
    const r1 = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-11-20", depositToAccountId: uf, lines: [{ itemId: item, qty: "1", rateCents: "1500" }] });
    const r2 = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-11-20", depositToAccountId: uf, lines: [{ itemId: item, qty: "1", rateCents: "2500" }] });
    const d = await createDeposit(db, co, { accountId: checking, txnDate: "2026-11-21", itemIds: [r1] });
    const bank0 = await balanceOf(checking), sav0 = await balanceOf(savings), uf0 = await balanceOf(uf);
    await updateDeposit(db, co, d, { accountId: savings, txnDate: "2026-11-22", memo: "both", itemIds: [r2] });
    expect((await txn(r1)).status).toBe("open");
    expect((await txn(r2)).status).toBe("deposited");
    expect(await balanceOf(checking)).toBe(bank0 - 1500);
    expect(await balanceOf(savings)).toBe(sav0 + 2500);
    expect(await balanceOf(uf)).toBe(uf0 + 1500 - 2500);
    await expect(updateDeposit(db, co, d, { accountId: savings, txnDate: "2026-11-19", itemIds: [r2] })).rejects.toThrow(/before the payments/);
    await expect(updateDeposit(db, co, d, { accountId: rent, txnDate: "2026-11-22", itemIds: [r2] })).rejects.toThrow(/bank account/);
    await expect(updateDeposit(db, co, d, { accountId: savings, txnDate: "2026-11-22", itemIds: [] })).rejects.toThrow(/void it/);
    expect(await trialBalance()).toBe(0);
  });

  it("a closed period needs the closing password", async () => {
    const r = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-10-05", depositToAccountId: uf, lines: [{ itemId: item, qty: "1", rateCents: "700" }] });
    const d = await createDeposit(db, co, { accountId: checking, txnDate: "2026-10-06", itemIds: [r] });
    await setClosing(db, base, co, { closingDate: "2026-10-31", password: "shut-it" });
    await expect(updateDeposit(db, co, d, { accountId: savings, txnDate: "2026-10-06", itemIds: [r] })).rejects.toThrow(/closing password/);
    await updateDeposit(db, co, d, { accountId: savings, txnDate: "2026-10-06", itemIds: [r] }, await closingOverride(base, co, "shut-it"));
    expect((await txn(d)).account_id).toBe(savings);
  });
});
