import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany, systemAccountId } from "@/lib/services/company";
import { listAccounts } from "@/lib/services/lists";
import { createInvoice, createPayment, getTransaction, listSales } from "@/lib/services/transactions";
import { deleteTransaction, voidTransaction } from "@/lib/services/accounting";
import {
  applyOpenCredits, createCreditMemo, createDeposit, createSalesReceipt, customerTransactions, docByToken, getCustomer, listItemsFull,
  isLinkPreview, markViewed, pendingDeposits, saveCustomer, saveItem, setCustomerActive, updateCreditMemo, updateInvoice, updateSalesReceipt,
} from "@/lib/services/sales";
import { docPdfData, sendInvoice } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";

let base: BaseDb;
let db: Db;
let co: string;
let cust: string;
let item: string;
let income: string;
let checking: string;
let uf: string;
const today = "2026-12-02";

const trialBalance = async () => Number((await db.query<{ d: number }>(`select coalesce(sum(debit_cents - credit_cents),0)::bigint d from ledger_entries where company_id = $1`, [co])).rows[0].d);
const balanceOf = async (acct: string) => (await listAccounts(db, co)).find((a) => a.id === acct)!.balance_cents;
const line = (qty: string, rate: string) => ({ itemId: item, qty, rateCents: rate });

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Sales Books", timezone: "America/Chicago" });
  income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  uf = await systemAccountId(db, co, "undeposited_funds");
});

describe("customers (S17 S18) and items (S19 S20)", () => {
  it("saves a full customer, refuses a duplicate name and a bad email", async () => {
    cust = await saveCustomer(db, co, null, { displayName: "Zoë's Café", companyName: "Zoë's Café LLC", emails: "zoe@example.test, books@example.test", billingAddress: { line1: "1 Main St", city: "Austin", region: "TX", postal: "78701" } });
    const c = await getCustomer(db, co, cust, today);
    expect(c?.emails).toEqual(["zoe@example.test", "books@example.test"]);
    await expect(saveCustomer(db, co, null, { displayName: "zoë's café" })).rejects.toThrow(/already has that display name/);
    await expect(saveCustomer(db, co, null, { displayName: "X", emails: "not-an-email" })).rejects.toThrow(/isn't a valid email/);
    await saveCustomer(db, co, cust, { displayName: "Zoë's Café", phone: "512-555-0100", emails: "zoe@example.test" });
    expect((await getCustomer(db, co, cust, today))?.phone).toBe("512-555-0100");
  });

  it("saves a service with a price and income account; refuses an expense account as income", async () => {
    item = await saveItem(db, co, null, { itemType: "service", name: "Pastry box", unitPriceCents: "2500", incomeAccountId: income, sku: "PB-1" });
    expect((await listItemsFull(db, co, { q: "pb-1" })).map((i) => i.name)).toEqual(["Pastry box"]);
    const exp = (await listAccounts(db, co)).find((a) => a.account_type === "expense")!.id;
    await expect(saveItem(db, co, null, { itemType: "service", name: "Bad", incomeAccountId: exp })).rejects.toThrow(/income account/);
    await expect(saveItem(db, co, null, { itemType: "service", name: "Other", sku: "PB-1", incomeAccountId: income })).rejects.toThrow(/SKU/);
  });
});

describe("invoice edit", () => {
  it("rewrites lines and postings; can't drop below what's been paid", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [line("4", "2500")] });
    await updateInvoice(db, co, inv, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [line("2", "2500"), line("1", "1000")] });
    let t = await getTransaction(db, co, inv, today);
    expect(t?.total_cents).toBe(6000);
    expect(t?.lines).toHaveLength(2);
    await createPayment(db, co, { customerId: cust, txnDate: "2026-11-05", depositToAccountId: checking, amountCents: 5000, applications: [{ invoiceId: inv, amountCents: 5000 }] });
    await expect(updateInvoice(db, co, inv, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [line("1", "1000")] })).rejects.toThrow(/can't go below/);
    const other = await saveCustomer(db, co, null, { displayName: "Someone else" });
    await expect(updateInvoice(db, co, inv, { customerId: other, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [line("2", "2500"), line("1", "1000")] })).rejects.toThrow(/customer can't change/);
    t = await getTransaction(db, co, inv, today);
    expect(t?.balance_cents).toBe(1000);
    expect(t?.status).toBe("partial");
    expect(await trialBalance()).toBe(0);
  });
});

describe("sales receipt (S25), deposit (S37)", () => {
  it("a receipt into Payments to deposit waits; a deposit moves it and the earlier payment to the bank", async () => {
    const rcpt = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-11-20", depositToAccountId: uf, lines: [line("2", "2500")] });
    const pay = await createPayment(db, co, { customerId: cust, txnDate: "2026-11-21", depositToAccountId: uf, amountCents: 1200, applications: [] });
    const pending = await pendingDeposits(db, co);
    expect(pending.map((p) => p.id).sort()).toEqual([rcpt, pay].sort());
    const bank0 = await balanceOf(checking);
    await expect(createDeposit(db, co, { accountId: checking, txnDate: "2026-11-19", itemIds: [rcpt] })).rejects.toThrow(/before the payments/);
    await expect(createDeposit(db, co, { accountId: income, txnDate: "2026-11-22", itemIds: [rcpt] })).rejects.toThrow(/bank account/);
    const dep = await createDeposit(db, co, { accountId: checking, txnDate: "2026-11-22", itemIds: [rcpt, pay] });
    expect(await balanceOf(checking)).toBe(bank0 + 5000 + 1200);
    expect(await balanceOf(uf)).toBe(0);
    expect(await pendingDeposits(db, co)).toEqual([]);
    await expect(createDeposit(db, co, { accountId: checking, txnDate: "2026-11-22", itemIds: [rcpt] })).rejects.toThrow(/already deposited/);
    await expect(voidTransaction(db, co, pay)).rejects.toThrow(/bank deposit/);
    // voiding the deposit puts both back in Payments to deposit
    await voidTransaction(db, co, dep);
    expect((await pendingDeposits(db, co)).length).toBe(2);
    expect((await getTransaction(db, co, pay, today))?.status).toBe("open");
    expect(await trialBalance()).toBe(0);
  });
});

describe("credit memo (S26)", () => {
  it("applies to the oldest open invoice; leftover stays as credit; void releases it", async () => {
    const c2 = await saveCustomer(db, co, null, { displayName: "Credit Customer" });
    const a = await createInvoice(db, co, { customerId: c2, txnDate: "2026-10-01", dueDate: "2026-10-31", lines: [line("1", "3000")] });
    const b = await createInvoice(db, co, { customerId: c2, txnDate: "2026-10-15", dueDate: "2026-11-14", lines: [line("1", "3000")] });
    const cm = await createCreditMemo(db, co, { customerId: c2, txnDate: "2026-11-01", lines: [line("1", "4000")] });
    expect((await getTransaction(db, co, a, today))?.balance_cents).toBe(0);
    expect((await getTransaction(db, co, b, today))?.balance_cents).toBe(2000);
    expect((await getTransaction(db, co, cm, today))?.balance_cents).toBe(0);
    const cust2 = await getCustomer(db, co, c2, today);
    expect(cust2?.open_cents).toBe(2000);
    // a credit that isn't applied now sits on the customer until it is
    const cm2 = await createCreditMemo(db, co, { customerId: c2, txnDate: "2026-11-02", lines: [line("1", "500")], applyNow: false });
    expect((await getCustomer(db, co, c2, today))?.credit_cents).toBe(500);
    await applyOpenCredits(db, co, c2);
    expect((await getTransaction(db, co, b, today))?.balance_cents).toBe(1500);
    expect((await getTransaction(db, co, cm2, today))?.status).toBe("closed");
    await voidTransaction(db, co, cm);
    expect((await getTransaction(db, co, a, today))?.balance_cents).toBe(3000);
    expect(await trialBalance()).toBe(0);
    expect((await customerTransactions(db, co, c2, today)).length).toBe(4);
  });

  it("an inactive customer must not owe anything", async () => {
    await expect(setCustomerActive(db, co, cust, false)).rejects.toThrow(/still owes/);
  });
});

describe("send and the customer view (S22)", () => {
  it("emails a link and the PDF; the link shows the invoice; a resend retires the old link", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-01", lines: [line("3", "2500")], customerMemo: "Thanks! 🎉" });
    const t = captureTransport();
    await sendInvoice(db, co, inv, { to: "zoe@example.test, books@example.test", subject: "Invoice from Sales Books" }, { appUrl: "https://books.example.test", today, transport: t });
    expect(t.sent.map((m) => m.to)).toEqual(["zoe@example.test", "books@example.test"]);
    const m = t.sent[0];
    expect(m.attachments?.[0].contentType).toBe("application/pdf");
    expect(Buffer.from(m.attachments![0].content).subarray(0, 5).toString()).toBe("%PDF-");
    const token = (m.text.match(/\/pay\/([A-Za-z0-9_-]+)/) ?? [])[1];
    const doc = await docByToken(base, token);
    expect(doc?.total_cents).toBe(7500);
    expect(doc?.customer).toBe("Zoë's Café");
    await markViewed(base, doc!.id);
    const after = await getTransaction(db, co, inv, today);
    expect(after?.status).toBe("sent");
    expect(after?.viewed_at).toBeTruthy();
    expect(after?.viewed_time).toMatch(/^\d{1,2}:\d\d [AP]M$/);
    expect((await listSales(db, co, { today })).find((r) => r.id === inv)?.viewed).toBe(true);
    expect((await customerTransactions(db, co, cust, today)).find((r) => r.id === inv)?.viewed).toBe(true);
    const log = await db.query<{ status: string }>(`select status from email_messages where transaction_id = $1`, [inv]);
    expect(log.rows.map((r) => r.status)).toEqual(["sent"]);
    await sendInvoice(db, co, inv, { to: "zoe@example.test", subject: "Again" }, { appUrl: "https://books.example.test", today, transport: t });
    expect(await docByToken(base, token)).toBeNull();
    expect(await docByToken(base, "short")).toBeNull();
  });

  it("a failing provider logs the failure and leaves the invoice unsent", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-01", lines: [line("1", "2500")] });
    await expect(sendInvoice(db, co, inv, { to: "zoe@example.test", subject: "S" }, { appUrl: "https://x.test", today, transport: captureTransport(9), backoffMs: [1, 1] })).rejects.toThrow(/couldn't be sent/);
    expect((await getTransaction(db, co, inv, today))?.status).toBe("open");
    const log = await db.query<{ status: string }>(`select status from email_messages where transaction_id = $1`, [inv]);
    expect(log.rows[0].status).toBe("failed");
    await deleteTransaction(db, co, inv);
  });

  it("BUG-010: a retry after one recipient fails doesn't email the others twice", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-01", lines: [line("1", "2500")] });
    const sent: string[] = [];
    let calls = 0;
    const flaky = { name: "flaky", async send(m: { to: string }) { calls++; if (calls === 2) throw new Error("provider hiccup"); sent.push(m.to); return { id: `m${calls}` }; } };
    await sendInvoice(db, co, inv, { to: "a@example.test, b@example.test", subject: "S" }, { appUrl: "https://x.test", today, transport: flaky, backoffMs: [1, 1] });
    expect(sent.sort()).toEqual(["a@example.test", "b@example.test"]);
    await deleteTransaction(db, co, inv);
  });

  it("BUG-011: a resend that fails keeps the customer's earlier link working", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-01", lines: [line("1", "2500")] });
    const ok = captureTransport();
    const unique = { name: "unique", send: async (m: Parameters<typeof ok.send>[0]) => { await ok.send(m); return { id: `bug011-${Date.now()}` }; } };
    await sendInvoice(db, co, inv, { to: "zoe@example.test", subject: "S" }, { appUrl: "https://x.test", today, transport: unique });
    const token = (ok.sent[0].text.match(/\/pay\/([A-Za-z0-9_-]+)/) ?? [])[1];
    await expect(sendInvoice(db, co, inv, { to: "zoe@example.test", subject: "Again" }, { appUrl: "https://x.test", today, transport: captureTransport(9), backoffMs: [1, 1] })).rejects.toThrow(/couldn't be sent/);
    expect((await docByToken(base, token))?.id).toBe(inv);
    await deleteTransaction(db, co, inv);
  });

  it("the PDF survives long text, emoji and many lines", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: today, dueDate: "2027-01-01", lines: Array.from({ length: 60 }, () => ({ itemId: item, qty: "1", rateCents: "100", description: "Very long description ".repeat(30) + "🍰" })) });
    const data = (await docPdfData(db, co, inv, today))!;
    const pdf = await renderDocPdf(data);
    expect(pdf.length).toBeGreaterThan(2000);
  });
});

describe("edit sales receipts and credit memos", () => {
  it("a receipt: lines, date and deposit account re-post; once in a deposit, only lines that keep the total", async () => {
    const r = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-11-25", depositToAccountId: checking, lines: [line("1", "3000")] });
    const bank0 = await balanceOf(checking);
    await updateSalesReceipt(db, co, r, { customerId: cust, txnDate: "2026-11-26", depositToAccountId: uf, refNo: "R-9", lines: [line("2", "2000")] });
    expect(await getTransaction(db, co, r, today)).toMatchObject({ txn_date: "2026-11-26", total_cents: 4000, status: "open", ref_no: "R-9" });
    expect(await balanceOf(checking)).toBe(bank0 - 3000);
    const dep = await createDeposit(db, co, { accountId: checking, txnDate: "2026-11-27", itemIds: [r] });
    await expect(updateSalesReceipt(db, co, r, { customerId: cust, txnDate: "2026-11-26", depositToAccountId: uf, lines: [line("1", "1000")] })).rejects.toThrow(/in a bank deposit/);
    await updateSalesReceipt(db, co, r, { customerId: cust, txnDate: "2026-11-26", depositToAccountId: uf, customerMemo: "thanks", lines: [line("4", "1000")] });
    expect((await getTransaction(db, co, r, today))?.status).toBe("deposited");
    await voidTransaction(db, co, dep);
    expect(await trialBalance()).toBe(0);
  });

  it("a credit memo: can't drop below what's used or change customer; a bigger one tops up open invoices", async () => {
    const c3 = await saveCustomer(db, co, null, { displayName: "Memo Edit Customer" });
    const a = await createInvoice(db, co, { customerId: c3, txnDate: "2026-10-01", dueDate: "2026-10-31", lines: [line("1", "5000")] });
    const cm = await createCreditMemo(db, co, { customerId: c3, txnDate: "2026-11-01", lines: [line("1", "2000")] });
    expect((await getTransaction(db, co, a, today))?.balance_cents).toBe(3000);
    await expect(updateCreditMemo(db, co, cm, { customerId: c3, txnDate: "2026-11-01", lines: [line("1", "1000")] })).rejects.toThrow(/20\.00 of it is already used/);
    await expect(updateCreditMemo(db, co, cm, { customerId: cust, txnDate: "2026-11-01", lines: [line("1", "2000")] })).rejects.toThrow(/customer can't change/);
    await updateCreditMemo(db, co, cm, { customerId: c3, txnDate: "2026-11-01", lines: [line("1", "3500")] });
    expect((await getTransaction(db, co, a, today))?.balance_cents).toBe(1500);
    expect(await getTransaction(db, co, cm, today)).toMatchObject({ total_cents: 3500, balance_cents: 0, status: "closed" });
    expect(await trialBalance()).toBe(0);
  });

  it("void ones, and another user, are refused", async () => {
    const r = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-11-25", depositToAccountId: checking, lines: [line("1", "100")] });
    const other = asUser(base, await makeUser(base));
    await expect(updateSalesReceipt(other, co, r, { customerId: cust, txnDate: "2026-11-25", depositToAccountId: checking, lines: [line("1", "999")] })).rejects.toThrow(/no longer exists/);
    await voidTransaction(db, co, r);
    await expect(updateSalesReceipt(db, co, r, { customerId: cust, txnDate: "2026-11-25", depositToAccountId: checking, lines: [line("1", "100")] })).rejects.toThrow(/void/);
  });
});

describe("who counts as opening an invoice", () => {
  it("is a person with a browser, not an app fetching a preview of the link", () => {
    for (const ua of ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"]) expect(isLinkPreview(ua)).toBe(false);
    for (const ua of ["Slackbot-LinkExpanding 1.0", "facebookexternalhit/1.1 Facebot Twitterbot/1.0", "WhatsApp/2.23", "Mozilla/5.0 (compatible; Googlebot/2.1)", "", null]) expect(isLinkPreview(ua)).toBe(true);
  });
});
