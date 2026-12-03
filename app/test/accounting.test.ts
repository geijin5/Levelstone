import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany, systemAccountId } from "@/lib/services/company";
import { createContact, createItem, listAccounts, UserError } from "@/lib/services/lists";
import { createInvoice, createPayment, getTransaction } from "@/lib/services/transactions";
import { balanceSheet } from "@/lib/services/reports";
import {
  accountRegister, auditLog, closingOverride, createAccount, createJournalEntry, createTransfer, deleteTransaction,
  getAccount, setAccountActive, setClosing, updateAccount, updateCompanyInfo, voidTransaction,
} from "@/lib/services/accounting";

let base: BaseDb;
let db: Db;
let co: string;
let checking: string;
let customer: string;
let service: string;
let rent: string;

const id = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const balanceOf = async (acct: string) => (await listAccounts(db, co, { includeInactive: true })).find((a) => a.id === acct)!.balance_cents;

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Accounting Books", timezone: "America/Chicago" });
  checking = await id("Checking");
  rent = (await listAccounts(db, co)).find((a) => a.account_type === "expense")!.id;
  customer = await createContact(db, co, { kind: "customer", displayName: "Harbor Dental" });
  service = await createItem(db, co, { name: "Consulting", type: "service", unitPriceCents: 10000, incomeAccountId: await id("Service income") });
});

describe("accounts (S14)", () => {
  it("creates an account with an opening balance against Opening balance equity", async () => {
    const savings = await createAccount(db, co, { name: "Rainy day fund", accountType: "bank", detailType: "Savings", openingBalanceCents: 250000, openingDate: "2026-01-01" });
    expect(await balanceOf(savings)).toBe(250000);
    expect(await balanceOf(await systemAccountId(db, co, "opening_balance_equity"))).toBe(250000);
    expect(await trialBalance()).toBe(0);
  });

  it("a loan's opening balance is a credit (it goes up when you owe more)", async () => {
    const loan = await createAccount(db, co, { name: "Van loan", accountType: "long_term_liability", detailType: "Notes payable", openingBalanceCents: 1200000, openingDate: "2026-01-01" });
    expect(await balanceOf(loan)).toBe(1200000);
    expect((await balanceSheet(db, co, "2026-12-31", 1)).checks?.[0].ok).toBe(true);
  });

  it("refuses opening balances on income, A/R and A/P, and a missing date", async () => {
    await expect(createAccount(db, co, { name: "X", accountType: "income", detailType: "Service income", openingBalanceCents: 5 })).rejects.toThrow(/balance sheet/);
    await expect(createAccount(db, co, { name: "Y", accountType: "accounts_receivable", detailType: "Accounts receivable", openingBalanceCents: 5, openingDate: "2026-01-01" })).rejects.toThrow(/open invoices/);
    await expect(createAccount(db, co, { name: "Z", accountType: "bank", detailType: "Savings", openingBalanceCents: 5 })).rejects.toThrow(/date/);
  });

  it("sub-accounts must share the parent's type; no loops; duplicate numbers refused", async () => {
    const parent = await createAccount(db, co, { name: "Vehicle costs", number: "6500", accountType: "expense", detailType: "Travel" });
    const child = await createAccount(db, co, { name: "Fuel", accountType: "expense", detailType: "Travel", parentId: parent });
    await expect(createAccount(db, co, { name: "Wrong", accountType: "bank", detailType: "Savings", parentId: parent })).rejects.toThrow(/same type/);
    await expect(updateAccount(db, co, parent, { name: "Vehicle costs", accountType: "expense", detailType: "Travel", parentId: child })).rejects.toThrow(/under itself/);
    await expect(createAccount(db, co, { name: "Other", number: "6500", accountType: "expense", detailType: "Travel" })).rejects.toThrow(/number/);
    const tree = await listAccounts(db, co);
    expect(tree.find((a) => a.id === child)!.depth).toBe(1);
  });

  it("type is locked once an account has transactions; inactive needs a zero balance", async () => {
    const spare = await createAccount(db, co, { name: "Petty cash", accountType: "bank", detailType: "Cash on hand", openingBalanceCents: 1000, openingDate: "2026-02-01" });
    await expect(updateAccount(db, co, spare, { name: "Petty cash", accountType: "expense", detailType: "Travel" })).rejects.toThrow(/has transactions/);
    await expect(updateAccount(db, co, await systemAccountId(db, co, "undeposited_funds"), { name: "X", accountType: "bank", detailType: "Savings" })).rejects.toThrow(/built-in/);
    await expect(setAccountActive(db, co, spare, false)).rejects.toThrow(/still has a balance/);
    const empty = await createAccount(db, co, { name: "Old card", accountType: "credit_card", detailType: "Credit card" });
    await setAccountActive(db, co, empty, false);
    expect((await getAccount(db, co, empty))!.is_active).toBe(false);
    expect((await listAccounts(db, co)).some((a) => a.id === empty)).toBe(false);
    await expect(setAccountActive(db, co, await systemAccountId(db, co, "undeposited_funds"), false)).rejects.toThrow(/Built-in/);
  });
});

describe("journal entry (S35) and transfer (S36)", () => {
  it("posts a balanced entry and refuses an unbalanced one", async () => {
    const before = await balanceOf(rent);
    const je = await createJournalEntry(db, co, { txnDate: "2026-03-31", isAdjusting: true, lines: [
      { accountId: rent, debitCents: 12345, description: "Accrued rent" },
      { accountId: checking, creditCents: 12345 },
      { }, // a blank spare row is ignored
    ] });
    expect(await balanceOf(rent)).toBe(before + 12345);
    expect((await getTransaction(db, co, je, "2026-12-02"))?.doc_number).toMatch(/^\d+$/);
    await expect(createJournalEntry(db, co, { txnDate: "2026-03-31", lines: [{ accountId: rent, debitCents: 100 }, { accountId: checking, creditCents: 99 }] })).rejects.toThrow(/off by 0.01/);
    await expect(createJournalEntry(db, co, { txnDate: "2026-03-31", lines: [{ accountId: rent, debitCents: 100, creditCents: 100 }, { accountId: checking, creditCents: 100 }] })).rejects.toThrow(/not both/);
    await expect(createJournalEntry(db, co, { txnDate: "2026-03-31", lines: [{ accountId: rent, debitCents: 100 }] })).rejects.toThrow(/two lines/);
    expect(await trialBalance()).toBe(0);
  });

  it("A/R lines need a customer", async () => {
    const ar = await systemAccountId(db, co, "accounts_receivable");
    await expect(createJournalEntry(db, co, { txnDate: "2026-04-01", lines: [{ accountId: ar, debitCents: 500 }, { accountId: rent, creditCents: 500 }] })).rejects.toThrow(/need a name/);
    await createJournalEntry(db, co, { txnDate: "2026-04-01", lines: [{ accountId: ar, debitCents: 500, contactId: customer }, { accountId: rent, creditCents: 500 }] });
  });

  it("transfers between two balance sheet accounts only", async () => {
    const savings = await id("Rainy day fund");
    const s0 = await balanceOf(savings), c0 = await balanceOf(checking);
    await createTransfer(db, co, { fromAccountId: savings, toAccountId: checking, amountCents: 50000, txnDate: "2026-05-01" });
    expect(await balanceOf(savings)).toBe(s0 - 50000);
    expect(await balanceOf(checking)).toBe(c0 + 50000);
    await expect(createTransfer(db, co, { fromAccountId: checking, toAccountId: checking, amountCents: 1, txnDate: "2026-05-01" })).rejects.toThrow(/different/);
    await expect(createTransfer(db, co, { fromAccountId: checking, toAccountId: rent, amountCents: 1, txnDate: "2026-05-01" })).rejects.toThrow(/bank, card/);
    await expect(createTransfer(db, co, { fromAccountId: checking, toAccountId: savings, amountCents: 0, txnDate: "2026-05-01" })).rejects.toThrow(/amount/);
  });
});

describe("register (S15)", () => {
  it("shows every line for the account with a running balance that ends at the account balance", async () => {
    const savings = await id("Rainy day fund");
    const reg = (await accountRegister(db, co, savings))!;
    expect(reg.rows.map((r) => r.txn_type)).toEqual(["journal_entry", "transfer"]);
    expect(reg.rows[0].balance_cents).toBe(250000);
    expect(reg.rows[1].decrease_cents).toBe(50000);
    expect(reg.ending).toBe(await balanceOf(savings));
    const later = (await accountRegister(db, co, savings, { from: "2026-04-01" }))!;
    expect(later.opening).toBe(250000);
    expect(later.rows).toHaveLength(1);
  });
});

describe("void and delete", () => {
  it("voiding an invoice with a payment is refused; void the payment first, then the invoice", async () => {
    const inv = await createInvoice(db, co, { customerId: customer, txnDate: "2026-06-01", dueDate: "2026-07-01", lines: [{ itemId: service, qty: "2", rateCents: "10000" }] });
    const pay = await createPayment(db, co, { customerId: customer, txnDate: "2026-06-05", depositToAccountId: checking, amountCents: 5000, applications: [{ invoiceId: inv, amountCents: 5000 }] });
    await expect(voidTransaction(db, co, inv)).rejects.toThrow(/Payments are applied/);
    await voidTransaction(db, co, pay);
    let i = await getTransaction(db, co, inv, "2026-12-02");
    expect(i?.balance_cents).toBe(20000);
    expect(i?.status).toBe("open");
    await voidTransaction(db, co, inv);
    i = await getTransaction(db, co, inv, "2026-12-02");
    expect(i?.status).toBe("voided");
    expect(Number((await db.query<{ n: number }>(`select count(*)::int n from ledger_entries where transaction_id = $1`, [inv])).rows[0].n)).toBe(0);
    await expect(voidTransaction(db, co, inv)).rejects.toThrow(/already void/);
    expect(await trialBalance()).toBe(0);
  });

  it("deletes a journal entry and its lines", async () => {
    const je = await createJournalEntry(db, co, { txnDate: "2026-06-30", lines: [{ accountId: rent, debitCents: 700 }, { accountId: checking, creditCents: 700 }] });
    await deleteTransaction(db, co, je);
    expect(await getTransaction(db, co, je, "2026-12-02")).toBeNull();
    expect(await trialBalance()).toBe(0);
  });
});

describe("closing the books (F13)", () => {
  it("blocks posting and voiding in a closed period unless the closing password is given", async () => {
    const early = await createJournalEntry(db, co, { txnDate: "2026-07-15", lines: [{ accountId: rent, debitCents: 900 }, { accountId: checking, creditCents: 900 }] });
    await setClosing(db, base, co, { closingDate: "2026-07-31", password: "close-sesame" });
    const je = { txnDate: "2026-07-20", lines: [{ accountId: rent, debitCents: 100 }, { accountId: checking, creditCents: 100 }] };
    await expect(createJournalEntry(db, co, je)).rejects.toThrow(/closed period/);
    await expect(voidTransaction(db, co, early)).rejects.toThrow(/closed period/);
    await expect(closingOverride(base, co, "wrong")).rejects.toThrow(/isn't right/);
    await createJournalEntry(db, co, je, await closingOverride(base, co, "close-sesame"));
    await voidTransaction(db, co, early, await closingOverride(base, co, "close-sesame"));
    // after the closing date, no password needed
    await createJournalEntry(db, co, { ...je, txnDate: "2026-08-01" });
    const log = await auditLog(db, co, { entity: "transactions" });
    expect(log.some((e) => e.closing_override)).toBe(true);
  });

  it("users can't read the closing password, and non-admins can't close the books", async () => {
    await expect(db.query(`select * from company_secrets`)).rejects.toThrow(/permission denied/);
    const other = asUser(base, await makeUser(base));
    await expect(setClosing(other, base, co, { closingDate: "2027-01-01" })).rejects.toThrow(/Only an admin/);
    await setClosing(db, base, co, { closingDate: null });
  });
});

describe("company settings and the audit log", () => {
  it("updates company info, validates the EIN, and logs the change", async () => {
    await updateCompanyInfo(db, co, { name: "Accounting Books LLC", ein: "12-3456789", entityType: "llc", address: { city: "Austin" } });
    await expect(updateCompanyInfo(db, co, { name: "X", ein: "123" })).rejects.toThrow(/9-digit/);
    const log = await auditLog(db, co, { entity: "companies" });
    expect(log[0].action).toBe("update");
    expect(log[0].changes).toEqual(expect.arrayContaining(["name", "ein", "entity type"]));
  });

  it("a second company's user sees none of this audit log", async () => {
    const other = asUser(base, await makeUser(base));
    expect(await auditLog(other, co)).toEqual([]);
    expect(UserError).toBeDefined();
  });
});
