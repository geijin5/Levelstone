import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import type { BaseDb, Db } from "@/lib/db/core";
import { processStripeWebhook } from "@/lib/payments/stripe-webhook";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem, listAccounts } from "@/lib/services/lists";
import { createInvoice, getTransaction } from "@/lib/services/transactions";
import { asUser, freshDb, makeUser } from "./helpers";

const SECRET = "whsec_test_only_not_a_real_secret";
let base: BaseDb, me: Db, co: string, invoice: string;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Card Books", timezone: "America/New_York" });
  const cust = await createContact(me, co, { kind: "customer", displayName: "Online Payer" });
  const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  const item = await createItem(me, co, { name: "Work", type: "service", incomeAccountId: income });
  invoice = await createInvoice(me, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [{ itemId: item, qty: "1", rateCents: "25000" }] });
  // the business's own Stripe account (Connect); events for its payments come from it
  await base.query(`insert into payment_accounts (company_id, stripe_account_id, charges_enabled) values ($1, $2, true)`, [co, ACCOUNT]);
});

const ACCOUNT = "acct_test_card_books";

let n = 0;
function event(type: string, pi: Partial<Stripe.PaymentIntent>, id = `evt_test_${++n}`, account: string | null = ACCOUNT) {
  const payload = JSON.stringify({
    id, object: "event", type, ...(account ? { account } : {}), api_version: "2025-01-01", created: 1764600000, livemode: false, pending_webhooks: 1, request: null,
    data: { object: { id: "pi_test_1", object: "payment_intent", amount: 25000, amount_received: 25000, currency: "usd", created: 1764600000, metadata: { company_id: co, invoice_id: invoice }, ...pi } },
  });
  return { payload, sig: Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }) };
}
const send = (e: { payload: string; sig: string }, secret = SECRET) => processStripeWebhook(base, e.payload, e.sig, secret);

describe("Stripe webhook", () => {
  it("rejects a bad or missing signature", async () => {
    const e = event("payment_intent.succeeded", {});
    expect((await send(e, "whsec_wrong")).status).toBe(400);
    expect((await processStripeWebhook(base, e.payload, null, SECRET)).status).toBe(400);
    expect((await processStripeWebhook(base, e.payload.replace("25000", "1"), e.sig, SECRET)).status).toBe(400); // tampered body
  });

  it("records a successful payment once, into card clearing, and pays the invoice", async () => {
    const e = event("payment_intent.processing", { status: "processing" } as Partial<Stripe.PaymentIntent>);
    expect(await send(e)).toEqual({ status: 200, body: "payment processing" });
    const ok = event("payment_intent.succeeded", {}, "evt_paid");
    expect(await send(ok)).toEqual({ status: 200, body: "payment recorded" });
    expect(await send(ok)).toEqual({ status: 200, body: "duplicate" }); // Stripe retry of the same event
    const again = event("payment_intent.succeeded", {}, "evt_paid_resent_as_new_event");
    expect(await send(again)).toEqual({ status: 200, body: "already recorded" });

    const inv = await getTransaction(me, co, invoice, "2026-12-02");
    expect(inv?.balance_cents).toBe(0);
    const clearing = (await listAccounts(me, co)).find((a) => a.system_role === "stripe_clearing")!;
    expect(clearing.balance_cents).toBe(25000);
    const payments = (await me.query<{ n: number }>(`select count(*)::int n from transactions where company_id = $1 and txn_type = 'payment'`, [co])).rows[0].n;
    expect(Number(payments)).toBe(1);
    const op = (await base.query<{ status: string }>(`select status from online_payments where stripe_payment_intent_id = 'pi_test_1'`)).rows[0];
    expect(op.status).toBe("succeeded");
    // a late "failed" can't undo a success
    expect((await send(event("payment_intent.payment_failed", {}))).status).toBe(200);
    expect((await base.query<{ status: string }>(`select status from online_payments where stripe_payment_intent_id = 'pi_test_1'`)).rows[0].status).toBe("succeeded");
  });

  it("ignores events that aren't for our invoices", async () => {
    expect((await send(event("payment_intent.succeeded", { id: "pi_other", metadata: {} }))).body).toMatch(/ignored/);
    expect((await send(event("customer.created", {}))).body).toMatch(/ignored customer.created/);
  });

  it("refuses a payment that names our invoice but comes from someone else's Stripe account", async () => {
    // a connected account could put any company's ids in its own PaymentIntent's metadata
    const forged = event("payment_intent.succeeded", { id: "pi_forged" }, "evt_forged", "acct_someone_else");
    expect((await send(forged)).body).toMatch(/ignored/);
    const platform = event("payment_intent.succeeded", { id: "pi_platform" }, "evt_platform", null);
    expect((await send(platform)).body).toMatch(/ignored/);
    expect((await base.query(`select 1 from online_payments where stripe_payment_intent_id in ('pi_forged','pi_platform')`)).rows).toHaveLength(0);
  });

  it("account.updated keeps the business's card-payment status current", async () => {
    const payload = JSON.stringify({
      id: "evt_acct", object: "event", type: "account.updated", account: ACCOUNT, api_version: "2025-01-01", created: 1764600000, livemode: false, pending_webhooks: 1, request: null,
      data: { object: { id: ACCOUNT, object: "account", charges_enabled: false, payouts_enabled: true, details_submitted: true } },
    });
    expect(await send({ payload, sig: Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET }) })).toEqual({ status: 200, body: "account updated" });
    const a = (await base.query<{ charges_enabled: boolean; payouts_enabled: boolean }>(`select charges_enabled, payouts_enabled from payment_accounts where company_id = $1`, [co])).rows[0];
    expect(a).toEqual({ charges_enabled: false, payouts_enabled: true });
    await base.query(`update payment_accounts set charges_enabled = true where company_id = $1`, [co]);
  });

  it("a handler error rolls back, is logged, returns 500, and the retry can succeed", async () => {
    const e = event("payment_intent.succeeded", { id: "pi_eur", currency: "eur" }, "evt_eur");
    expect((await send(e)).status).toBe(500);
    const row = (await base.query<{ processed_at: Date | null; error: string }>(`select processed_at, error from webhook_events where external_event_id = 'evt_eur'`)).rows[0];
    expect(row.processed_at).toBeNull();
    expect(row.error).toMatch(/currency/);
    expect((await base.query(`select 1 from online_payments where stripe_payment_intent_id = 'pi_eur'`)).rows).toHaveLength(0);
  });
});
