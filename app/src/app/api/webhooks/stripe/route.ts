import { getBaseDb } from "@/lib/db/client";
import { processStripeWebhook } from "@/lib/payments/stripe-webhook";

/** Stripe calls this; see src/lib/payments/stripe-webhook.ts. Needs STRIPE_WEBHOOK_SECRET. */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("stripe webhooks are not configured", { status: 503 });
  const body = await req.text(); // the exact bytes Stripe signed
  const r = await processStripeWebhook(await getBaseDb(), body, req.headers.get("stripe-signature"), secret);
  return new Response(r.body, { status: r.status });
}
