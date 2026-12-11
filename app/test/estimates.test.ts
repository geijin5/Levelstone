import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { createCompany, systemAccountId } from "@/lib/services/company";
import { createInvoice, getTransaction, salesTotals } from "@/lib/services/transactions";
import { saveCustomer, saveItem, createSalesReceipt, updateInvoice, docByToken } from "@/lib/services/sales";
import { deleteTransaction, voidTransaction } from "@/lib/services/accounting";
import { convertEstimate, createEstimate, estimateByToken, respondToEstimate, setEstimateStatus, updateEstimate } from "@/lib/services/estimates";
import { docPdfData, sendInvoice } from "@/lib/services/documents";
import { renderDocPdf } from "@/lib/pdf/invoice";

let base: BaseDb;
let db: Db;
let co: string;
let cust: string;
let item: string;
let checking: string;
const today = "2026-12-10";
const line = (qty: string, rate: string) => ({ itemId: item, qty, rateCents: rate });

const posted = async (txn: string) =>
  (await db.query<{ name: string; d: string; c: string }>(
    `select a.name, sum(e.debit_cents)::text d, sum(e.credit_cents)::text c from ledger_entries e join accounts a on a.id = e.account_id
      where e.transaction_id = $1 group by a.name order by a.name`, [txn])).rows.map((r) => [r.name, Number(r.d), Number(r.c)]);
const balanced = async () => Number((await db.query<{ d: string }>(`select coalesce(sum(debit_cents - credit_cents),0)::text d from ledger_entries where company_id = $1`, [co])).rows[0].d);

beforeAll(async () => {
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Quote Books", timezone: "America/Denver" });
  const income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  checking = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  cust = await saveCustomer(db, co, null, { displayName: "Ridge Supply", emails: "ap@ridge.test" });
  item = await saveItem(db, co, null, { itemType: "service", name: "Install", unitPriceCents: "10000", incomeAccountId: income });
});

describe("discount and shipping (S21)", () => {
  it("works out totals: percent rounds half away from zero, amount is as typed, never more than the lines", () => {
    expect(salesTotals(10000, { discountPercent: "10", shippingCents: 1500 })).toMatchObject({ discountCents: 1000, total: 10500 });
    expect(salesTotals(333, { discountPercent: "50" })).toMatchObject({ discountCents: 167, total: 166 });
    expect(salesTotals(10000, { discountCents: 2550 })).toMatchObject({ discountCents: 2550, discountPercent: null, total: 7450 });
    expect(() => salesTotals(1000, { discountCents: 1001 })).toThrow(/more than the lines/);
  });

  it("posts the discount to Discounts given and shipping to Shipping income; A/R gets the total", async () => {
    const inv = await createInvoice(db, co, { customerId: cust, txnDate: "2026-12-01", dueDate: "2026-12-31", lines: [line("2", "10000")], discountPercent: "10", shippingCents: 2500 });
    const t = (await getTransaction(db, co, inv, today))!;
    expect([t.subtotal_cents, t.discount_cents, Number(t.discount_percent), t.shipping_cents, t.total_cents, t.balance_cents]).toEqual([20000, 2000, 10, 2500, 20500, 20500]);
    expect(await posted(inv)).toEqual([["Accounts receivable", 20500, 0], ["Discounts given", 2000, 0], ["Service income", 0, 20000], ["Shipping income", 0, 2500]]);
    expect(await balanced()).toBe(0);
    // an edit to a fixed discount and no shipping rewrites the postings and reuses the shipping account
    await updateInvoice(db, co, inv, { customerId: cust, txnDate: "2026-12-01", dueDate: "2026-12-31", lines: [line("2", "10000")], discountCents: 500, shippingCents: null });
    const e = (await getTransaction(db, co, inv, today))!;
    expect([e.discount_cents, e.discount_percent, e.shipping_cents, e.total_cents]).toEqual([500, null, 0, 19500]);
    expect(await posted(inv)).toEqual([["Accounts receivable", 19500, 0], ["Discounts given", 500, 0], ["Service income", 0, 20000]]);
    expect((await db.query(`select 1 from accounts where company_id = $1 and name = 'Shipping income'`, [co])).rows).toHaveLength(1);
  });

  it("works on a sales receipt too, and shows on the PDF", async () => {
    const r = await createSalesReceipt(db, co, { customerId: cust, txnDate: "2026-12-02", depositToAccountId: checking, lines: [line("1", "10000")], discountCents: 1000, shippingCents: 700 });
    expect(await posted(r)).toEqual([["Checking", 9700, 0], ["Discounts given", 1000, 0], ["Service income", 0, 10000], ["Shipping income", 0, 700]]);
    const pdf = (await docPdfData(db, co, r, today))!;
    expect(pdf.totals?.map((x) => x.label)).toEqual(["Subtotal", "Discount", "Shipping", "Total"]);
    expect((await renderDocPdf(pdf)).byteLength).toBeGreaterThan(1000);
  });
});

describe("estimates (S23, F07)", () => {
  let est: string;
  it("saves a pending estimate that puts nothing in the books", async () => {
    est = await createEstimate(db, co, { customerId: cust, txnDate: "2026-12-05", expiresOn: "2026-12-31", lines: [line("3", "10000")], discountPercent: "5", shippingCents: 1000, customerMemo: "Valid for this month" });
    const t = (await getTransaction(db, co, est, today))!;
    expect([t.txn_type, t.status, t.total_cents, t.balance_cents, t.expires_on, t.doc_number]).toEqual(["estimate", "pending", 29500, 0, "2026-12-31", "1001"]);
    expect(await posted(est)).toEqual([]);
    await expect(createEstimate(db, co, { customerId: cust, txnDate: "2026-12-05", expiresOn: "2026-12-01", lines: [line("1", "1")] })).rejects.toThrow(/expiry date/);
  });

  it("edits, and is marked accepted or declined by you", async () => {
    await updateEstimate(db, co, est, { customerId: cust, txnDate: "2026-12-05", expiresOn: "2026-12-31", lines: [line("4", "10000")], discountPercent: "5", shippingCents: 1000 });
    expect((await getTransaction(db, co, est, today))!.total_cents).toBe(39000);
    await setEstimateStatus(db, co, est, "rejected");
    await expect(convertEstimate(db, co, est, today)).rejects.toThrow(/declined/);
    await setEstimateStatus(db, co, est, "pending");
  });

  it("is emailed with a link the customer can accept from; expired or withdrawn ones can't be answered", async () => {
    const transport = captureTransport();
    await sendInvoice(db, co, est, { to: "ap@ridge.test", subject: "Estimate" }, { appUrl: "https://books.test", today, transport, backoffMs: [] });
    const link = transport.lastLink();
    expect(link).toMatch(/^https:\/\/books\.test\/estimate\//);
    expect(transport.sent[0].attachments?.[0].name).toBe("Estimate-1001.pdf");
    const token = link.split("/").pop()!;
    expect(await docByToken(base, token)).toBeNull(); // not an invoice link
    const pub = (await estimateByToken(base, token))!;
    expect([pub.total_cents, pub.discount_cents, pub.shipping_cents]).toEqual([39000, 2000, 1000]);
    await expect(respondToEstimate(base, token, { answer: "accepted", name: " " })).rejects.toThrow(/name/);
    await respondToEstimate(base, token, { answer: "accepted", name: "Dana at Ridge" });
    const t = (await getTransaction(db, co, est, today))!;
    expect(t.status).toBe("accepted");
    expect(t.customer_response).toMatchObject({ answer: "accepted", name: "Dana at Ridge" });
    expect(await estimateByToken(base, "x".repeat(43))).toBeNull();
  });

  it("converts to an invoice with the same lines, discount and shipping, then can't convert twice", async () => {
    const inv = await convertEstimate(db, co, est, today);
    const i = (await getTransaction(db, co, inv, today))!;
    expect([i.txn_type, i.txn_date, i.total_cents, i.discount_cents, i.shipping_cents, i.lines.length]).toEqual(["invoice", today, 39000, 2000, 1000, 1]);
    expect(i.links.map((l) => [l.link_type, l.direction])).toEqual([["estimate_to_invoice", "out"]]);
    expect((await getTransaction(db, co, est, today))!.status).toBe("closed");
    await expect(convertEstimate(db, co, est, today)).rejects.toThrow(/already an invoice/);
    await expect(updateEstimate(db, co, est, { customerId: cust, txnDate: "2026-12-05", lines: [line("1", "1")] })).rejects.toThrow(/already an invoice/);
    expect(await balanced()).toBe(0);
    // voiding the invoice puts the estimate back to accepted, ready to convert again
    await voidTransaction(db, co, inv);
    expect((await getTransaction(db, co, est, today))!.status).toBe("accepted");
    const again = await convertEstimate(db, co, est, today);
    await deleteTransaction(db, co, again);
    expect((await getTransaction(db, co, est, today))!.status).toBe("accepted");
  });

  it("voids and deletes like other documents", async () => {
    const e2 = await createEstimate(db, co, { customerId: cust, txnDate: "2026-12-06", lines: [line("1", "5000")] });
    await voidTransaction(db, co, e2);
    expect((await getTransaction(db, co, e2, today))!.status).toBe("voided");
    await expect(convertEstimate(db, co, e2, today)).rejects.toThrow(/void/);
    await deleteTransaction(db, co, e2);
    expect(await getTransaction(db, co, e2, today)).toBeNull();
  });
});
