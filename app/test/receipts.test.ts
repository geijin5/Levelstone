import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, captureTransport, freshDb, makeUser } from "./helpers";
import { processStripeWebhook } from "@/lib/payments/stripe-webhook";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice, createPayment } from "@/lib/services/transactions";
import { voidTransaction } from "@/lib/services/accounting";
import { receiptPdfData, sendPaymentReceipt } from "@/lib/services/documents";

// The customer's receipt when a payment comes in: automatic for card payments (Stripe webhook),
// and from Receive payment when the box is ticked (the action calls sendPaymentReceipt).

const SECRET = "whsec_test_only_not_a_real_secret";
const ACCOUNT = "acct_test_receipts";
const today = "2026-12-02";
let base: BaseDb, me: Db, co: string, item: string, bank: string, withEmail: string, noEmail: string;
// one fake mailer for the file: its message ids must stay unique, as a real provider's are
const t = captureTransport();

const invoice = (customerId: string, cents: string) =>
  createInvoice(me, co, { customerId, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [{ itemId: item, qty: "1", rateCents: cents }] });
const receiptsFor = async (paymentId: string) =>
  (await base.query<{ status: string; to_emails: string[] }>(`select status, to_emails from email_messages where transaction_id = $1 and kind = 'payment_receipt' order by created_at`, [paymentId])).rows;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Receipt Books", timezone: "America/New_York" });
  await me.query(`update companies set settings = settings || '{"email":"hello@receipt-books.example"}' where id = $1`, [co]);
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  bank = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Checking'`, [co])).rows[0].id;
  item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: income });
  withEmail = await createContact(me, co, { kind: "customer", displayName: "Pat", email: "pat@example.test" });
  noEmail = await createContact(me, co, { kind: "customer", displayName: "No Mail" });
  await base.query(`insert into payment_accounts (company_id, stripe_account_id, charges_enabled) values ($1, $2, true)`, [co, ACCOUNT]);
});

describe("card payment receipt (Stripe webhook)", () => {
  let inv: string;
  function event(id: string, pi = "pi_receipt_1") {
    const payload = JSON.stringify({
      id, object: "event", type: "payment_intent.succeeded", account: ACCOUNT, api_version: "2025-01-01", created: 1764600000, livemode: false, pending_webhooks: 1, request: null,
      data: { object: { id: pi, object: "payment_intent", amount: 12000, amount_received: 12000, currency: "usd", created: 1764600000, metadata: { company_id: co, invoice_id: inv } } },
    });
    return processStripeWebhook(base, payload, Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }), SECRET, 300, undefined, { transport: t });
  }

  it("goes once, to where the invoice was sent, from the business", async () => {
    inv = await invoice(withEmail, "12000");
    await me.query(`update transactions set bill_email = '{billing@pat.example}' where id = $1`, [inv]);
    const n = t.sent.length;
    expect(await event("evt_r1")).toEqual({ status: 200, body: "payment recorded" });
    expect(t.sent).toHaveLength(n + 1);
    const m = t.sent[n];
    expect(m.to).toBe("billing@pat.example");
    expect(m.subject).toBe("Receipt for your payment to Receipt Books");
    expect(m.fromName).toBe("Receipt Books via Levelstone");
    expect(m.replyTo).toBe("hello@receipt-books.example");
    expect(m.tag).toBe("payment_receipt");
    expect(m.text).toContain("received your payment of $120.00 on 12/01/2025");
    expect(m.text).toMatch(/Invoice \d+: \$120\.00, paid in full/);

    // a Stripe retry, and the same payment arriving as a new event, send nothing more
    expect((await event("evt_r1")).body).toBe("duplicate");
    expect((await event("evt_r1_again")).body).toBe("already recorded");
    expect(t.sent).toHaveLength(n + 1);
  });

  it("a receipt that can't be sent doesn't fail the event; the payment is still recorded", async () => {
    inv = await invoice(withEmail, "12000");
    const down = captureTransport(99);
    const payload = JSON.stringify({
      id: "evt_r2", object: "event", type: "payment_intent.succeeded", account: ACCOUNT, api_version: "2025-01-01", created: 1764600000, livemode: false, pending_webhooks: 1, request: null,
      data: { object: { id: "pi_receipt_2", object: "payment_intent", amount: 12000, amount_received: 12000, currency: "usd", created: 1764600000, metadata: { company_id: co, invoice_id: inv } } },
    });
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    const origError = console.error;
    console.error = () => {};
    try {
      expect(await processStripeWebhook(base, payload, sig, SECRET, 300, undefined, { transport: { name: "down", send: (m) => down.send(m) } })).toEqual({ status: 200, body: "payment recorded" });
    } finally {
      console.error = origError;
    }
    const pay = (await base.query<{ payment_transaction_id: string }>(`select payment_transaction_id from online_payments where stripe_payment_intent_id = 'pi_receipt_2'`)).rows[0].payment_transaction_id;
    expect(await receiptsFor(pay)).toEqual([{ status: "failed", to_emails: ["pat@example.test"] }]);
    // sent again from the payment's page
    const r = await sendPaymentReceipt(me, co, pay, { again: true, transport: t });
    expect(r).toEqual({ status: "sent", to: ["pat@example.test"], failed: [] });
  });
});

describe("receipt for a payment recorded by hand", () => {
  it("says what's still owed and what's kept as credit", async () => {
    const a = await invoice(withEmail, "10000");
    const b = await invoice(withEmail, "5000");
    // $120 received: $100 pays A in full, $15 toward B, $5 left as credit
    const pay = await createPayment(me, co, { customerId: withEmail, txnDate: today, depositToAccountId: bank, amountCents: 12000, refNo: "CHK-42",
      applications: [{ invoiceId: a, amountCents: 10000 }, { invoiceId: b, amountCents: 1500 }] });
    const n = t.sent.length;
    const r = await sendPaymentReceipt(me, co, pay, { transport: t, replyTo: "owner@example.test" });
    expect(r).toEqual({ status: "sent", to: ["pat@example.test"], failed: [] });
    const m = t.sent[n];
    expect(m.text).toContain("$120.00 on 12/02/2026 (ref. CHK-42)");
    expect(m.text).toMatch(/: \$100\.00, paid in full/);
    expect(m.text).toMatch(/: \$15\.00, \$35\.00 still owed/);
    expect(m.text).toContain("$5.00 of it is kept as a credit");
    // the receipt as a PDF laid out like the invoice
    const pdf = m.attachments?.find((a) => a.contentType === "application/pdf");
    expect(pdf?.name).toBe("Payment-receipt-12-02-2026.pdf");
    expect(Buffer.from(pdf!.content).subarray(0, 5).toString()).toBe("%PDF-");
    const d = (await receiptPdfData(me, co, pay))!;
    expect(d).toMatchObject({ kind: "Payment receipt", partyLabel: "Received from", status: "PAID", totals: [{ label: "Amount received", value: "$120.00", strong: true }] });
    expect(d.facts).toContainEqual(["Reference", "CHK-42"]);
    // each invoice, then what it was for
    expect(d.lines.map((l) => [l.rate, l.amount])).toEqual([["Paid in full", "$100.00"], ["", ""], ["$35.00", "$15.00"], ["", ""], ["", "$5.00"]]);
    expect(d.lines[1]).toMatchObject({ description: expect.stringMatching(/^– \S/), qty: "$100.00" });
    expect(d.lines[3]).toMatchObject({ qty: "$50.00" });
    expect(d.lines[4].description).toBe("Kept as credit toward your next invoice");
    if (process.env.RECEIPT_PDF_OUT) (await import("node:fs")).writeFileSync(process.env.RECEIPT_PDF_OUT, pdf!.content);
    expect(m.html).not.toContain("cid:logo"); // no logo set
    expect(m.replyTo).toBe("hello@receipt-books.example"); // the business's email beats the person who saved it

    // the automatic receipt goes once; a resend is a new one
    expect(await sendPaymentReceipt(me, co, pay, { transport: t })).toEqual({ status: "already_sent" });
    expect((await sendPaymentReceipt(me, co, pay, { again: true, transport: t })).status).toBe("sent");
    expect((await receiptsFor(pay)).map((x) => x.status)).toEqual(["sent", "sent"]);
  });

  it("no email on file: nothing sent, and nothing logged", async () => {
    const inv = await invoice(noEmail, "4000");
    const pay = await createPayment(me, co, { customerId: noEmail, txnDate: today, depositToAccountId: bank, amountCents: 4000, applications: [{ invoiceId: inv, amountCents: 4000 }] });
    const n = t.sent.length;
    expect(await sendPaymentReceipt(me, co, pay, { transport: t })).toEqual({ status: "no_email" });
    expect(t.sent).toHaveLength(n);
    expect(await receiptsFor(pay)).toEqual([]);
  });

  it("a void payment has no receipt", async () => {
    const inv = await invoice(withEmail, "3000");
    const pay = await createPayment(me, co, { customerId: withEmail, txnDate: today, depositToAccountId: bank, amountCents: 3000, applications: [{ invoiceId: inv, amountCents: 3000 }] });
    await voidTransaction(me, co, pay);
    await expect(sendPaymentReceipt(me, co, pay, { transport: t })).rejects.toThrow(/void payment/);
  });

  it("only the business's own payments", async () => {
    const other = asUser(base, await makeUser(base));
    const co2 = await createCompany(other, { name: "Someone Else", timezone: "America/New_York" });
    const anyPay = (await base.query<{ id: string }>(`select id from transactions where company_id = $1 and txn_type = 'payment' and voided_at is null limit 1`, [co])).rows[0].id;
    await expect(sendPaymentReceipt(other, co2, anyPay, { transport: t })).rejects.toThrow(/no longer exists/);
    await expect(sendPaymentReceipt(other, co, anyPay, { transport: t })).rejects.toThrow(/no longer exists/); // RLS: not their books
  });
});
