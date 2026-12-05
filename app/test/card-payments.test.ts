import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact, createItem } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { storeViewToken } from "@/lib/services/sales";
import { getPaymentAccount, paymentState, payableAccount, refreshPaymentAccount, setAcceptOnline, startCheckout, startOnboarding, type StripeApi } from "@/lib/payments/connect";

function fakeStripe() {
  let n = 0;
  const calls = { accounts: [] as unknown[], links: [] as unknown[], sessions: [] as { params: Record<string, unknown>; opts: unknown }[] };
  const state = { charges_enabled: false };
  const api: StripeApi & { calls: typeof calls; state: typeof state } = {
    calls, state,
    accounts: {
      async create(params) { calls.accounts.push(params); return { id: `acct_${++n}`, charges_enabled: false, payouts_enabled: false, details_submitted: false }; },
      async retrieve(id) { return { id, charges_enabled: state.charges_enabled, payouts_enabled: state.charges_enabled, details_submitted: true }; },
    },
    accountLinks: { async create(p) { calls.links.push(p); return { url: "https://connect.stripe.test/setup/abc" }; } },
    checkout: { sessions: { async create(params, opts) { calls.sessions.push({ params: params as Record<string, unknown>, opts }); return { id: "cs_1", url: "https://checkout.stripe.test/c/pay/cs_1" }; } } },
    charges: { async retrieve() { throw new Error("not used"); } },
    balanceTransactions: { async list() { throw new Error("not used"); } },
  };
  return api;
}

let base: BaseDb, db: Db, co: string, invoice: string;
const TOKEN = "t".repeat(48);
const prevKey = process.env.STRIPE_SECRET_KEY;

beforeAll(async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_fake_for_unit_tests";
  base = await freshDb();
  db = asUser(base, await makeUser(base));
  co = await createCompany(db, { name: "Card Shop", timezone: "America/New_York" });
  const cust = await createContact(db, co, { kind: "customer", displayName: "Paying Customer", email: "pays@example.test" });
  const income = (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = 'Service income'`, [co])).rows[0].id;
  const item = await createItem(db, co, { name: "Work", type: "service", incomeAccountId: income });
  invoice = await createInvoice(db, co, { customerId: cust, txnDate: "2026-11-01", dueDate: "2026-12-01", lines: [{ itemId: item, qty: "2", rateCents: "12500" }] });
  await base.query(`update transactions set status = 'open' where id = $1 and status = 'draft'`, [invoice]);
  await storeViewToken(base, co, invoice, TOKEN);
});
afterAll(() => {
  if (prevKey === undefined) delete process.env.STRIPE_SECRET_KEY;
  else process.env.STRIPE_SECRET_KEY = prevKey;
});

describe("setting up card payments (Stripe Connect)", () => {
  it("makes the business its own Stripe account once, and sends the admin to Stripe's setup", async () => {
    const stripe = fakeStripe();
    expect(paymentState(await getPaymentAccount(base, co))).toBe("none");
    expect(await startOnboarding(base, co, stripe)).toBe("https://connect.stripe.test/setup/abc");
    expect(await startOnboarding(base, co, stripe)).toBe("https://connect.stripe.test/setup/abc"); // back again later: same account
    expect(stripe.calls.accounts).toHaveLength(1);
    expect(stripe.calls.accounts[0]).toMatchObject({
      country: "US",
      controller: { stripe_dashboard: { type: "full" }, fees: { payer: "account" }, losses: { payments: "stripe" } },
      metadata: { company_id: co },
    });
    expect(stripe.calls.links[0]).toMatchObject({ account: "acct_1", type: "account_onboarding" });
    expect(paymentState(await getPaymentAccount(base, co))).toBe("incomplete");
    // members can read the status; nobody signed in can write it
    expect((await db.query(`select stripe_account_id from payment_accounts`)).rows).toHaveLength(1);
    await expect(db.query(`update payment_accounts set charges_enabled = true`)).rejects.toThrow(/permission denied/);
  });

  it("no Pay button until Stripe says the account can take payments", async () => {
    const stripe = fakeStripe();
    const inv = { company_id: co, balance_cents: 25000, voided: false };
    expect(await payableAccount(base, inv)).toBeNull();
    await expect(startCheckout(base, TOKEN, stripe)).rejects.toThrow(/isn’t switched on/);
    stripe.state.charges_enabled = true;
    await refreshPaymentAccount(base, co, stripe);
    expect(paymentState(await getPaymentAccount(base, co))).toBe("ready");
    expect(await payableAccount(base, inv)).toBe("acct_1");
    expect(await payableAccount(base, { ...inv, balance_cents: 49 })).toBeNull(); // under Stripe's minimum
    expect(await payableAccount(base, { ...inv, voided: true })).toBeNull();
    await setAcceptOnline(base, co, false);
    expect(await payableAccount(base, inv)).toBeNull();
    await setAcceptOnline(base, co, true);
  });

  it("Checkout charges the open balance from the database, on the business's account, and tags the invoice", async () => {
    const stripe = fakeStripe();
    expect(await startCheckout(base, TOKEN, stripe)).toBe("https://checkout.stripe.test/c/pay/cs_1");
    const { params, opts } = stripe.calls.sessions[0];
    expect(opts).toEqual({ stripeAccount: "acct_1" });
    expect(params).toMatchObject({
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: 25000 } }],
      payment_intent_data: { metadata: { company_id: co, invoice_id: invoice } },
      customer_email: "pays@example.test",
      success_url: expect.stringMatching(new RegExp(`/pay/${TOKEN}\\?paid=1$`)),
      cancel_url: expect.stringMatching(new RegExp(`/pay/${TOKEN}$`)),
    });
    // Levelstone takes nothing
    expect(JSON.stringify(params)).not.toMatch(/application_fee/);
  });

  it("won't start a second payment while a bank payment is on its way, or for a bad link", async () => {
    const stripe = fakeStripe();
    await base.query(`insert into online_payments (company_id, invoice_id, stripe_payment_intent_id, amount_cents, status) values ($1,$2,'pi_ach',25000,'processing')`, [co, invoice]);
    await expect(startCheckout(base, TOKEN, stripe)).rejects.toThrow(/already on its way/);
    await base.query(`delete from online_payments where stripe_payment_intent_id = 'pi_ach'`);
    await expect(startCheckout(base, "x".repeat(48), stripe)).rejects.toThrow(/doesn’t work/);
    expect(stripe.calls.sessions).toHaveLength(0);
  });

  it("books kept in another currency can't turn it on yet", async () => {
    const c2 = await createCompany(asUser(base, await makeUser(base)), { name: "Euro Books", timezone: "Europe/Paris" });
    await base.query(`update companies set home_currency = 'EUR' where id = $1`, [c2]);
    await expect(startOnboarding(base, c2, fakeStripe())).rejects.toThrow(/US dollars/);
  });
});
