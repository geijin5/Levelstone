import Stripe from "stripe";
import type { Queryable } from "@/lib/db/core";
import { APP_NAME } from "@/lib/brand";
import { UserError } from "@/lib/services/lists";

/**
 * Card payments on invoices, through Stripe Connect.
 *
 * Levelstone is free and takes nothing from payments. Each business connects its own Stripe
 * account: Stripe collects its details, the business is the merchant, pays Stripe's own fees, and
 * sees everything in its own Stripe dashboard (a "full dashboard" account, what Stripe used to call
 * Standard). We create the account, send the admin through Stripe's onboarding, and create Checkout
 * sessions on that account when a customer presses Pay. No card details touch this app.
 *
 * STRIPE_SECRET_KEY is the operator's platform key (Connect switched on in the Stripe dashboard).
 */

/** the parts of the Stripe SDK we use, so tests can hand in a fake */
export type StripeApi = {
  accounts: {
    create(params: Stripe.AccountCreateParams, opts?: Stripe.RequestOptions): Promise<Pick<Stripe.Account, "id" | "charges_enabled" | "payouts_enabled" | "details_submitted">>;
    retrieve(id: string): Promise<Pick<Stripe.Account, "id" | "charges_enabled" | "payouts_enabled" | "details_submitted">>;
  };
  accountLinks: { create(params: Stripe.AccountLinkCreateParams): Promise<{ url: string }> };
  checkout: { sessions: { create(params: Stripe.Checkout.SessionCreateParams, opts?: Stripe.RequestOptions): Promise<{ id: string; url: string | null }> } };
  /** the fee on a payment: the charge with its balance transaction */
  charges: { retrieve(id: string, params: Stripe.ChargeRetrieveParams, opts: Stripe.RequestOptions): Promise<{ id: string; balance_transaction: string | { fee: number; net: number } | null }> };
  /** what a payout was made of */
  balanceTransactions: {
    list(params: Stripe.BalanceTransactionListParams, opts: Stripe.RequestOptions): Promise<{
      data: { id: string; type: string; net: number; source: string | { id: string; object: string; payment_intent?: string | { id: string } | null } | null }[];
      has_more: boolean;
    }>;
  };
};

export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;

let client: StripeApi | null = null;
export function stripeApi(): StripeApi {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new UserError("Card payments aren’t switched on for this Levelstone yet.");
  client ??= new Stripe(key, { appInfo: { name: APP_NAME }, maxNetworkRetries: 2 }) as unknown as StripeApi;
  return client;
}

const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

/** Stripe charges at least this much in USD; a smaller balance has no Pay button */
export const MIN_CHARGE_CENTS = 50;

export type PaymentAccount = {
  stripe_account_id: string; charges_enabled: boolean; payouts_enabled: boolean; details_submitted: boolean; accept_online: boolean;
  payout_account_id: string | null; fee_account_id: string | null;
};

export async function getPaymentAccount(db: Queryable, companyId: string): Promise<PaymentAccount | null> {
  const r = await db.query<PaymentAccount>(
    `select stripe_account_id, charges_enabled, payouts_enabled, details_submitted, accept_online, payout_account_id, fee_account_id from payment_accounts where company_id = $1`,
    [companyId],
  );
  return r.rows[0] ?? null;
}

/** where the settings card stands: not started, started but Stripe still needs something, or taking payments */
export function paymentState(a: PaymentAccount | null): "none" | "incomplete" | "ready" {
  if (!a) return "none";
  return a.charges_enabled ? "ready" : "incomplete";
}

/**
 * Make the business's Stripe account if it has none, and return Stripe's onboarding link for it.
 * `base` is the owner connection: payment_accounts is written by the server only. The caller has
 * already checked the person is an admin of `companyId`.
 */
export async function startOnboarding(base: Queryable, companyId: string, stripe: StripeApi = stripeApi()): Promise<string> {
  let acct = await getPaymentAccount(base, companyId);
  if (!acct) {
    const co = (await base.query<{ name: string; home_currency: string }>(`select name, home_currency from companies where id = $1`, [companyId])).rows[0];
    if (!co) throw new UserError("Those books weren’t found.");
    if (co.home_currency.toUpperCase() !== "USD") throw new UserError("Card payments work for books kept in US dollars for now.");
    const created = await stripe.accounts.create(
      {
        country: "US",
        business_profile: { name: co.name.slice(0, 100) },
        // the business owns the account and its dashboard, pays Stripe's fees, and Stripe (not us)
        // carries the risk of losses: the same as a business signing up with Stripe directly
        controller: { stripe_dashboard: { type: "full" }, fees: { payer: "account" }, losses: { payments: "stripe" }, requirement_collection: "stripe" },
        metadata: { company_id: companyId },
      },
      // two admins pressing the button at once get the same account
      { idempotencyKey: `levelstone-connect-${companyId}` },
    );
    await base.query(
      `insert into payment_accounts (company_id, stripe_account_id, charges_enabled, payouts_enabled, details_submitted)
       values ($1,$2,$3,$4,$5) on conflict (company_id) do nothing`,
      [companyId, created.id, created.charges_enabled, created.payouts_enabled, created.details_submitted],
    );
    acct = (await getPaymentAccount(base, companyId))!;
  }
  const link = await stripe.accountLinks.create({
    account: acct.stripe_account_id,
    type: "account_onboarding",
    refresh_url: `${appUrl()}/settings/payments?stripe=retry`,
    return_url: `${appUrl()}/settings/payments?stripe=back`,
  });
  return link.url;
}

/** ask Stripe where the account stands (on return from onboarding; the webhook keeps it current after) */
export async function refreshPaymentAccount(base: Queryable, companyId: string, stripe: StripeApi = stripeApi()): Promise<PaymentAccount | null> {
  const acct = await getPaymentAccount(base, companyId);
  if (!acct) return null;
  const a = await stripe.accounts.retrieve(acct.stripe_account_id);
  await recordAccount(base, a);
  return getPaymentAccount(base, companyId);
}

export async function recordAccount(db: Queryable, a: Pick<Stripe.Account, "id" | "charges_enabled" | "payouts_enabled" | "details_submitted">): Promise<number> {
  const r = await db.query(
    `update payment_accounts set charges_enabled = $2, payouts_enabled = $3, details_submitted = $4 where stripe_account_id = $1 returning 1`,
    [a.id, !!a.charges_enabled, !!a.payouts_enabled, !!a.details_submitted],
  );
  return r.rows.length;
}

export async function setAcceptOnline(base: Queryable, companyId: string, on: boolean) {
  await base.query(`update payment_accounts set accept_online = $2 where company_id = $1`, [companyId, on]);
}

// ---------------------------------------------------------------------------
// the Pay button on the customer's invoice page (S22)
// ---------------------------------------------------------------------------

type PayableInvoice = {
  id: string; company_id: string; company: string; doc_number: string | null; balance_cents: number; voided: boolean; home_currency: string; customer_email: string | null;
};

/** can this invoice be paid by card right now? Returns the account to charge, or null. */
export async function payableAccount(base: Queryable, inv: Pick<PayableInvoice, "company_id" | "balance_cents" | "voided">): Promise<string | null> {
  if (!stripeConfigured() || inv.voided || inv.balance_cents < MIN_CHARGE_CENTS) return null;
  const a = await getPaymentAccount(base, inv.company_id);
  return a && a.charges_enabled && a.accept_online ? a.stripe_account_id : null;
}

/** a payment by bank transfer that's on its way, so the page doesn't invite paying twice */
export async function pendingOnline(base: Queryable, invoiceId: string): Promise<number> {
  const r = await base.query<{ n: string | null }>(`select sum(amount_cents)::text as n from online_payments where invoice_id = $1 and status = 'processing'`, [invoiceId]);
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * A Stripe Checkout session for the invoice's open balance, on the business's own account. The
 * amount is read from the database here, never from the browser. The webhook records the payment.
 */
export async function startCheckout(base: Queryable, token: string, stripe: StripeApi = stripeApi()): Promise<string> {
  const { docByToken } = await import("@/lib/services/sales");
  const d = await docByToken(base, token);
  if (!d) throw new UserError("This link doesn’t work anymore. Ask the business for a fresh one.");
  const extra = (await base.query<{ home_currency: string; email: string | null }>(
    `select co.home_currency, c.emails[1] as email from transactions t join companies co on co.id = t.company_id join contacts c on c.id = t.contact_id where t.id = $1`,
    [d.id],
  )).rows[0];
  const account = await payableAccount(base, d);
  if (!account) throw new UserError(d.balance_cents === 0 ? "This invoice is already paid." : "Online payment isn’t switched on for this invoice.");
  const pending = await pendingOnline(base, d.id);
  if (pending > 0) throw new UserError("A bank payment for this invoice is already on its way. It can take a few business days to arrive.");

  const label = `Invoice ${d.doc_number ?? ""} from ${d.company}`.replace(/\s+/g, " ").slice(0, 200);
  const back = `${appUrl()}/pay/${token}`;
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: extra.home_currency.toLowerCase(), unit_amount: d.balance_cents, product_data: { name: label } } }],
      // card, plus whatever else the business switched on in its own Stripe dashboard (bank debit, wallets)
      payment_intent_data: { description: label, metadata: { company_id: d.company_id, invoice_id: d.id } },
      metadata: { company_id: d.company_id, invoice_id: d.id },
      customer_email: extra.email && /^[^\s@]+@[^\s@]+$/.test(extra.email) ? extra.email : undefined,
      success_url: `${back}?paid=1`,
      cancel_url: back,
    },
    { stripeAccount: account },
  );
  if (!session.url) throw new Error("Stripe returned a Checkout session without a URL");
  return session.url;
}
