import Stripe from "stripe";
import type { BaseDb, Db, Queryable } from "@/lib/db/core";
import { companyToday, systemAccountId } from "@/lib/services/company";
import { createPayment } from "@/lib/services/transactions";

/**
 * Stripe → books (F05). The route hands us the raw body; we:
 * 1. verify the signature with your endpoint secret (no API key needed);
 * 2. record the event id in webhook_events, and skip it if it was already processed (Stripe retries);
 * 3. handle it in the same DB transaction that marks it processed, so a crash can't half-apply it.
 * A handler error rolls back, stores the error, and returns 500 so Stripe tries again later.
 *
 * PaymentIntents are created by the public invoice page (S22, milestone M7) with
 * metadata { company_id, invoice_id }. Anything without that metadata isn't ours and is ignored.
 */
export type WebhookResult = { status: number; body: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function processStripeWebhook(db: BaseDb, rawBody: string, signature: string | null, secret: string, toleranceSec = 300): Promise<WebhookResult> {
  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signature ?? "", secret, toleranceSec);
  } catch {
    return { status: 400, body: "invalid signature" };
  }
  try {
    const outcome = await db.transaction(async (tx) => {
      await tx.query(
        `insert into webhook_events (provider, external_event_id, payload) values ('stripe', $1, $2) on conflict (provider, external_event_id) do nothing`,
        [event.id, JSON.stringify(event)],
      );
      const row = (await tx.query<{ id: string; processed_at: Date | null }>(
        `select id, processed_at from webhook_events where provider = 'stripe' and external_event_id = $1 for update`,
        [event.id],
      )).rows[0];
      if (row.processed_at) return "duplicate";
      const note = await handle(tx, event);
      await tx.query(`update webhook_events set processed_at = now(), error = null where id = $1`, [row.id]);
      return note;
    });
    return { status: 200, body: outcome };
  } catch (e) {
    const msg = String((e as Error).message ?? e).slice(0, 1000);
    await db.query(
      `insert into webhook_events (provider, external_event_id, payload, error) values ('stripe', $1, $2, $3)
       on conflict (provider, external_event_id) do update set error = excluded.error`,
      [event.id, JSON.stringify(event), msg],
    ).catch(() => {});
    console.error(`stripe webhook ${event.id} (${event.type}) failed: ${msg}`);
    return { status: 500, body: "failed" };
  }
}

/** run a service that wants its own transaction inside the one we already hold */
const inTx = (tx: Queryable): Db => ({ query: (s, p) => tx.query(s, p), transaction: (fn) => fn(tx) });

async function handle(tx: Queryable, event: Stripe.Event): Promise<string> {
  switch (event.type) {
    case "payment_intent.succeeded":
      return paymentSucceeded(tx, event.data.object);
    case "payment_intent.processing":
      return setStatus(tx, event.data.object, "processing");
    case "payment_intent.payment_failed":
      return setStatus(tx, event.data.object, "failed");
    default:
      // charge.refunded and payout.paid arrive with M7 (refunds, payout → bank deposit matching)
      return `ignored ${event.type}`;
  }
}

function ours(pi: Stripe.PaymentIntent): { companyId: string; invoiceId: string } | null {
  const { company_id, invoice_id } = pi.metadata ?? {};
  return UUID.test(company_id ?? "") && UUID.test(invoice_id ?? "") ? { companyId: company_id!, invoiceId: invoice_id! } : null;
}

async function setStatus(tx: Queryable, pi: Stripe.PaymentIntent, status: "processing" | "failed"): Promise<string> {
  const ref = ours(pi);
  if (!ref) return "ignored: not one of our invoices";
  await tx.query(
    `insert into online_payments (company_id, invoice_id, stripe_payment_intent_id, amount_cents, status)
     select $1, t.id, $3, $4, $5 from transactions t where t.id = $2 and t.company_id = $1 and t.txn_type = 'invoice'
     on conflict (stripe_payment_intent_id) do update set status = excluded.status
       where online_payments.status not in ('succeeded', 'refunded')`,
    [ref.companyId, ref.invoiceId, pi.id, pi.amount, status],
  );
  return `payment ${status}`;
}

async function paymentSucceeded(tx: Queryable, pi: Stripe.PaymentIntent): Promise<string> {
  const ref = ours(pi);
  if (!ref) return "ignored: not one of our invoices";
  const inv = (await tx.query<{ contact_id: string; balance_cents: number; home_currency: string; timezone: string }>(
    `select t.contact_id, t.balance_cents, c.home_currency, c.timezone
       from transactions t join companies c on c.id = t.company_id
      where t.id = $1 and t.company_id = $2 and t.txn_type = 'invoice' and t.voided_at is null for update of t`,
    [ref.invoiceId, ref.companyId],
  )).rows[0];
  if (!inv) return "ignored: invoice not found";
  if (pi.currency.toUpperCase() !== inv.home_currency.toUpperCase()) throw new Error(`currency ${pi.currency} doesn't match the company's ${inv.home_currency}`);

  const existing = (await tx.query<{ payment_transaction_id: string | null }>(
    `select payment_transaction_id from online_payments where stripe_payment_intent_id = $1`, [pi.id],
  )).rows[0];
  if (existing?.payment_transaction_id) return "already recorded";

  const amount = pi.amount_received || pi.amount;
  const clearing = await systemAccountId(tx, ref.companyId, "stripe_clearing");
  const paidOn = companyToday({ timezone: inv.timezone }, new Date(pi.created * 1000));
  const paymentId = await createPayment(inTx(tx), ref.companyId, {
    customerId: inv.contact_id,
    txnDate: paidOn,
    depositToAccountId: clearing,
    amountCents: amount,
    refNo: pi.id.slice(0, 40),
    memo: "Paid online by card or bank transfer",
    // anything over the open balance stays on the customer as a credit
    applications: [{ invoiceId: ref.invoiceId, amountCents: Math.min(amount, inv.balance_cents) }],
  });
  await tx.query(
    `insert into online_payments (company_id, invoice_id, stripe_payment_intent_id, amount_cents, status, payment_transaction_id)
     values ($1, $2, $3, $4, 'succeeded', $5)
     on conflict (stripe_payment_intent_id) do update set status = 'succeeded', amount_cents = excluded.amount_cents, payment_transaction_id = excluded.payment_transaction_id`,
    [ref.companyId, ref.invoiceId, pi.id, amount, paymentId],
  );
  return "payment recorded";
}
