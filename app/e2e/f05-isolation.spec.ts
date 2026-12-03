import Stripe from "stripe";
import { test, expect, asDemo, asSecond, label, seen } from "./fixtures";

// F05 customer pays online: only the webhook exists so far (pay page S22 is M7), so F05-H1 is
// blocked; the webhook is covered here and in test/stripe-webhook.test.ts.
// ISO: a second user's data must be invisible (applies to every flow).

test.describe("F05 Stripe webhook over HTTP", () => {
  test("F05-N1 unsigned or badly signed requests are refused", async ({ request }) => {
    expect((await request.post("/api/webhooks/stripe", { data: "{}" })).status()).toBe(400);
    expect((await request.post("/api/webhooks/stripe", { data: "{}", headers: { "stripe-signature": "t=1,v1=deadbeef" } })).status()).toBe(400);
  });

  test("F05-E1 a signed event for someone else's invoice is ignored, and a replay is a duplicate", async ({ request }) => {
    const payload = JSON.stringify({
      id: "evt_e2e_1", object: "event", type: "payment_intent.succeeded", api_version: "2025-01-01", created: 1764600000, livemode: false, pending_webhooks: 1, request: null,
      data: { object: { id: "pi_e2e_1", object: "payment_intent", amount: 100, amount_received: 100, currency: "usd", created: 1764600000, metadata: { company_id: "00000000-0000-4000-8000-000000000000", invoice_id: "00000000-0000-4000-8000-000000000000" } } },
    });
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_e2e_test_only" });
    const first = await request.post("/api/webhooks/stripe", { data: payload, headers: { "stripe-signature": sig, "content-type": "application/json" } });
    expect(first.status()).toBe(200);
    expect(await first.text()).toMatch(/ignored/);
    const again = await request.post("/api/webhooks/stripe", { data: payload, headers: { "stripe-signature": sig, "content-type": "application/json" } });
    expect(await again.text()).toBe("duplicate");
  });

  test("CRON-N1 the cleanup job needs its secret", async ({ request }) => {
    expect((await request.get("/api/cron/cleanup")).status()).toBe(401);
    expect((await request.get("/api/cron/cleanup", { headers: { authorization: "Bearer e2e-cron-secret" } })).status()).toBe(200);
  });
});

test.describe("ISO a second user sees none of the first user's books", () => {
  test("ISO-1 direct links to another company's invoice, payment and customer filter show nothing", async ({ browser }) => {
    const demo = await browser.newContext(asDemo);
    const d = await demo.newPage();
    await d.goto("/sales");
    const invoiceHref = await d.locator('tbody a[href^="/sales/invoices/"]').first().getAttribute("href");
    const paymentHref = await d.locator('tbody a[href^="/sales/payments/"]').first().getAttribute("href");
    await d.goto("/sales/customers");
    const custHref = await d.getByRole("link", { name: /Receive payment/ }).first().getAttribute("href");
    await demo.close();

    const second = await browser.newContext(asSecond);
    const s = await second.newPage();
    for (const href of [invoiceHref!, paymentHref!]) {
      await s.goto(href);
      await expect(seen(s, /could not be found/i)).toBeVisible();
    }
    await s.goto(custHref!); // demo's customer id on second's payment form: not preselected, not listed
    await expect(s.getByRole("combobox", { name: "Customer" })).toContainText(/Choose/);
    await s.goto("/sales");
    await expect(seen(s, "Second Shop").first()).toBeVisible();
    await expect(seen(s, "Juniper Lane")).toHaveCount(0);
    await second.close();
  });
});
