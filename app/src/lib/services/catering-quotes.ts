import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { BRAND_COLORS } from "@/lib/brand";
import { notify, type Deps } from "./alerts";
import { getOrder } from "./catering";
import { UserError } from "./lists";

/**
 * Catering quotes: the order as a page the customer opens from a link, with the event, what it
 * costs and the deposit. They type their name and accept (or decline, with a note); the business
 * gets an alert and the order shows who accepted, when, and at what total. Changing the order
 * afterwards shows that it differs from what they accepted, and sending it again asks again.
 */

const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });

export type QuoteState = { token: string | null; sent_at: string | null; answer: "accepted" | "declined" | null; answered_at: string | null; name: string | null; note: string | null; total_cents: number | null };
export async function quoteState(db: Queryable, companyId: string, orderId: string): Promise<QuoteState | null> {
  const r = (await db.query<QuoteState & { total_cents: string | null }>(
    `select quote_token as token, quote_sent_at::text as sent_at, quote_answer as answer, quote_answered_at::text as answered_at, quote_name as name, quote_note as note, quote_total_cents::text as total_cents
       from catering_orders where id = $1 and company_id = $2`, [orderId, companyId])).rows[0];
  return r ? { ...r, total_cents: r.total_cents == null ? null : Number(r.total_cents) } : null;
}

/** makes the quote's link (or keeps it); asking again clears an earlier answer */
export async function quoteLink(db: Queryable, companyId: string, orderId: string, opts: { askAgain?: boolean } = {}): Promise<string> {
  const o = await getOrder(db, companyId, orderId);
  if (!o) throw new UserError("That order no longer exists");
  if (o.status === "cancelled") throw new UserError("This order is cancelled");
  if (!o.lines.length) throw new UserError("Add what you’re charging first: the quote shows it");
  const r = (await db.query<{ quote_token: string }>(
    `update catering_orders set quote_token = coalesce(quote_token, $3)
            ${opts.askAgain ? ", quote_answer = null, quote_answered_at = null, quote_name = null, quote_note = null, quote_total_cents = null" : ""}
      where id = $1 and company_id = $2 returning quote_token`, [orderId, companyId, randomBytes(24).toString("base64url")])).rows[0];
  return r.quote_token;
}

export async function stopQuote(db: Queryable, companyId: string, orderId: string): Promise<void> {
  await db.query(`update catering_orders set quote_token = null where id = $1 and company_id = $2`, [orderId, companyId]);
}

/** emails the customer the quote's link; returns who it went to */
export async function sendQuote(db: Queryable, companyId: string, orderId: string, origin: string, transport: Transport = getTransport()): Promise<string> {
  const o = await getOrder(db, companyId, orderId);
  if (!o) throw new UserError("That order no longer exists");
  if (!o.customer_email) throw new UserError(`${o.customer} has no email address. Add one on the customer, or copy the link and send it yourself`);
  const answered = (await quoteState(db, companyId, orderId))?.answer;
  const token = await quoteLink(db, companyId, orderId, { askAgain: !!answered });
  const c = (await db.query<{ name: string; email: string | null; phone: string | null }>(`select name, settings->>'email' as email, settings->>'phone' as phone from companies where id = $1`, [companyId])).rows[0];
  const business = c.name.replace(/\.$/, "");
  const url = `${origin}/q/${token}`;
  const first = o.customer.split(/\s+/)[0];
  const subject = `Your quote from ${business}: ${o.title}`;
  const text = [`Hi ${first},`, "", `Here's the quote for ${o.title} on ${longDate(o.event_date)}. You can look it over and accept it here:`, "", url, "", "Questions? Just reply to this email.", "", business].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:${BRAND_COLORS.ink}"><p>Hi ${esc(first)},</p>`
    + `<p>Here’s the quote for <strong>${esc(o.title)}</strong> on ${esc(longDate(o.event_date))}. You can look it over and accept it here:</p>`
    + `<p><a href="${esc(url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};text-decoration:none;font-weight:600">See the quote</a></p>`
    + `<p>Questions? Just reply to this email.</p><p>${esc(business)}</p></div>`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'catering_quote', $2, $3, $4) returning id`,
    [companyId, [o.customer_email], subject.slice(0, 300), `catering-quote:${orderId}:${Date.now()}`]);
  const d = await deliverEach(transport, [o.customer_email], { subject, text, html, tag: "catering_quote", fromName: business, replyTo: c.email || undefined });
  await recordDelivery(db, msg.rows[0].id, d);
  if (!d.delivered.length) throw new UserError(`The email to ${o.customer_email} didn’t go through. Try again, or copy the link and send it yourself`);
  await db.query(`update catering_orders set quote_sent_at = now() where id = $1 and company_id = $2`, [orderId, companyId]);
  return o.customer_email;
}

export type PublicQuote = {
  business: string; business_email: string | null; business_phone: string | null;
  title: string; customer: string; event_date: string; start_time: string | null; place: string | null; guests: number | null; shop: string | null;
  lines: { item: string; description: string | null; qty: number; rate_cents: number; amount_cents: number }[];
  total_cents: number; deposit_cents: number;
  answer: "accepted" | "declined" | null; answered_at: string | null; name: string | null; changed: boolean;
  closed: "cancelled" | "passed" | null;
};

/** the customer's view, by the link; null when it's wrong or was turned off. Server only */
export async function publicQuote(base: BaseDb, tok: string): Promise<(PublicQuote & { id: string; company_id: string }) | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const o = (await base.query<{ id: string; company_id: string; business: string; business_email: string | null; business_phone: string | null; title: string; customer: string; event_date: string; start_time: string | null; place: string | null; guests: number | null; shop: string | null; deposit_cents: string; status: string; answer: "accepted" | "declined" | null; answered_at: string | null; name: string | null; accepted_total: string | null; today: string }>(
    `select o.id, o.company_id, c.name as business, c.settings->>'email' as business_email, c.settings->>'phone' as business_phone, o.title, k.display_name as customer, o.event_date::text,
            to_char(o.start_time, 'HH24:MI') as start_time, o.place, o.guests, l.name as shop, o.deposit_cents::text, o.status,
            o.quote_answer as answer, o.quote_answered_at::text as answered_at, o.quote_name as name, o.quote_total_cents::text as accepted_total,
            (now() at time zone c.timezone)::date::text as today
       from catering_orders o join companies c on c.id = o.company_id join contacts k on k.id = o.customer_id left join locations l on l.id = o.location_id
      where o.quote_token = $1`, [tok])).rows[0];
  if (!o) return null;
  const lines = (await base.query<{ item: string; description: string | null; qty: string; rate_cents: string }>(
    `select i.name as item, x.description, x.qty::text, x.rate_cents::text from catering_lines x join items i on i.id = x.item_id where x.order_id = $1 order by x.position`, [o.id])).rows
    .map((l) => ({ item: l.item, description: l.description, qty: Number(l.qty), rate_cents: Number(l.rate_cents), amount_cents: Math.round(Number(l.qty) * Number(l.rate_cents)) }));
  const total = lines.reduce((t, l) => t + l.amount_cents, 0);
  return {
    id: o.id, company_id: o.company_id, business: o.business.replace(/\.$/, ""), business_email: o.business_email, business_phone: o.business_phone,
    title: o.title, customer: o.customer, event_date: o.event_date, start_time: o.start_time, place: o.place, guests: o.guests, shop: o.shop,
    lines, total_cents: total, deposit_cents: Number(o.deposit_cents),
    answer: o.answer, answered_at: o.answered_at, name: o.name,
    changed: o.answer === "accepted" && o.accepted_total != null && Number(o.accepted_total) !== total,
    closed: o.status === "cancelled" ? "cancelled" : o.event_date < o.today ? "passed" : null,
  };
}

export const answerInput = z.object({
  answer: z.enum(["accepted", "declined"]),
  name: z.string().trim().min(1, "Type your name").max(120),
  note: z.string().trim().max(1000).optional().transform((v) => v || null),
});

/** the customer accepts or declines from the link; the business hears about it */
export async function answerQuote(base: BaseDb, tok: string, raw: z.input<typeof answerInput>, deps: Deps = {}): Promise<"accepted" | "declined"> {
  const v = answerInput.parse(raw);
  const q = await publicQuote(base, tok);
  if (!q) throw new UserError("This link doesn’t work anymore. Ask for a fresh one.");
  if (q.closed === "cancelled") throw new UserError("This order was cancelled.");
  if (q.closed === "passed") throw new UserError("The event date has passed.");
  if (q.answer === "accepted" && !q.changed && v.answer === "accepted") return "accepted";
  await base.query(
    `update catering_orders set quote_answer = $2, quote_answered_at = now(), quote_name = $3, quote_note = $4, quote_total_cents = $5 where id = $1`,
    [q.id, v.answer, v.name, v.note, v.answer === "accepted" ? q.total_cents : null]);
  try {
    await notify(base, q.company_id, "catering", {
      title: v.answer === "accepted" ? `Quote accepted: ${q.title}` : `Quote declined: ${q.title}`,
      lines: [`${v.name} ${v.answer} it${v.answer === "accepted" ? ` at ${(q.total_cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}` : ""}.`, ...(v.note ? [`“${v.note}”`] : []),
        ...(v.answer === "accepted" && q.deposit_cents ? ["Make and send the deposit invoice from the order."] : [])],
      href: `/catering/${q.id}`,
    }, deps);
  } catch (e) {
    console.error(`quote alert ${q.id}: ${(e as Error).message}`);
  }
  return v.answer;
}
