import type { OutgoingEmail, Transport } from "./transport";

export type Delivery = { delivered: string[]; failed: string[]; providerId: string; last: string };

/**
 * Sends one message per recipient, each with up to `backoff.length + 1` attempts of its own, so a
 * retry never repeats a copy that already went out. Never throws: the caller logs the outcome.
 */
export async function deliverEach(transport: Transport, to: string[], msg: Omit<OutgoingEmail, "to">, backoff = [250, 1000]): Promise<Delivery> {
  const delivered: string[] = [], failed: string[] = [];
  let providerId = "", last = "";
  for (const addr of to) {
    let ok = false;
    for (let attempt = 1; attempt <= backoff.length + 1 && !ok; attempt++) {
      try {
        const r = await transport.send({ ...msg, to: addr });
        providerId ||= r.id;
        ok = true;
      } catch (e) {
        last = String((e as Error).message ?? e).slice(0, 400);
        if (attempt <= backoff.length) await new Promise((res) => setTimeout(res, backoff[attempt - 1]));
      }
    }
    (ok ? delivered : failed).push(addr);
  }
  return { delivered, failed, providerId, last };
}

/**
 * Records the outcome on the email_messages row. When nothing was delivered the row is marked
 * failed and its idempotency key freed, so the next daily run tries again.
 */
export async function recordDelivery(db: { query: (sql: string, params?: unknown[]) => Promise<unknown> }, messageId: string, d: Delivery): Promise<void> {
  if (!d.delivered.length) {
    await db.query(`update email_messages set status = 'failed', error = $2, idempotency_key = idempotency_key || ':failed:' || extract(epoch from clock_timestamp())::text where id = $1`, [messageId, d.last]);
    return;
  }
  await db.query(
    `update email_messages set status = 'sent', sent_at = now(), provider_message_id = $2, error = $3 where id = $1`,
    [messageId, d.providerId || null, d.failed.length ? `Not delivered to ${d.failed.join(", ")}: ${d.last}` : null],
  );
}
