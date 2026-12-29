import "server-only";
import type { BaseDb } from "@/lib/db/core";
import { getTransport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { BRAND_COLORS } from "@/lib/brand";
import { companyToday } from "./company";
import { notify, type Deps } from "./alerts";
import { onHandAt } from "./stock";

/**
 * The day before a catering order: an alert to the team (the time, the place and the stock to bring,
 * with what's on hand at its shop), and, unless it's turned off on the order, a short reminder email
 * to the customer. Each goes once: the order is marked before anything is sent.
 */

const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
export const clock = (t: string | null) => {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
};
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

type Due = {
  id: string; company_id: string; business: string; business_email: string | null; business_phone: string | null; timezone: string;
  title: string; event_date: string; start_time: string | null; place: string | null; guests: number | null; location_id: string | null; location: string | null;
  customer: string; customer_email: string | null; remind_customer: boolean; team_reminded_on: string | null; customer_reminded_on: string | null;
};

export async function runCateringReminders(base: BaseDb, opts: { now?: Date } & Deps = {}): Promise<{ team: number; customers: number; failures: number }> {
  const now = opts.now ?? new Date();
  const utc = now.toISOString().slice(0, 10);
  // a rough window first; each company's own "tomorrow" decides
  const due = (await base.query<Due>(
    `select o.id, o.company_id, co.name as business, co.settings->>'email' as business_email, co.settings->>'phone' as business_phone, co.timezone,
            o.title, o.event_date::text, to_char(o.start_time, 'HH24:MI') as start_time, o.place, o.guests, o.location_id, l.name as location,
            c.display_name as customer, c.emails[1] as customer_email, o.remind_customer, o.team_reminded_on::text, o.customer_reminded_on::text
       from catering_orders o join companies co on co.id = o.company_id join contacts c on c.id = o.customer_id left join locations l on l.id = o.location_id
      where o.status = 'open' and o.event_date between $1::date and $1::date + 2
        and (o.team_reminded_on is null or (o.remind_customer and o.customer_reminded_on is null))
      order by o.event_date, o.start_time nulls last`, [utc])).rows;
  let team = 0, customers = 0, failures = 0;
  for (const o of due) {
    const today = companyToday({ timezone: o.timezone }, now);
    if (o.event_date !== addDays(today, 1)) continue;
    const when = [clock(o.start_time) && `at ${clock(o.start_time)}`, o.place && `at ${o.place}`].filter(Boolean).join(" ");

    if (!o.team_reminded_on && (await base.query(`update catering_orders set team_reminded_on = $2 where id = $1 and team_reminded_on is null returning id`, [o.id, today])).rows.length) {
      try {
        const st = (await base.query<{ stock_item_id: string; name: string; unit: string; qty: string }>(
          `select s.stock_item_id, i.name, i.unit, s.qty::text from catering_stock s join stock_items i on i.id = s.stock_item_id where s.order_id = $1 order by lower(i.name)`, [o.id])).rows;
        const have = await onHandAt(base, o.company_id, st.map((s) => s.stock_item_id), o.location_id);
        const lines = [
          `${o.customer}${o.guests ? `, ${o.guests} guests` : ""}${when ? ` ${when}` : ""}`,
          ...st.map((s) => {
            const n = Number(s.qty), h = have.get(s.stock_item_id) ?? 0;
            return `Bring ${n} ${s.unit} ${s.name}${h < n ? ` (only ${h} at ${o.location ?? "your shops"})` : ""}`;
          }),
        ];
        await notify(base, o.company_id, "catering", { title: `Tomorrow: ${o.title}`, lines, href: `/catering/${o.id}` }, opts);
        team++;
      } catch (e) {
        failures++;
        console.error(`catering reminder ${o.id}: ${(e as Error).message}`);
      }
    }

    if (o.remind_customer && o.customer_email && !o.customer_reminded_on
      && (await base.query(`update catering_orders set customer_reminded_on = $2 where id = $1 and customer_reminded_on is null returning id`, [o.id, today])).rows.length) {
      try {
        const first = o.customer.split(/\s+/)[0];
        const subject = `See you tomorrow: ${o.title}`;
        const date = longDate(o.event_date);
        const contact = o.business_phone ? `Questions? Reply to this email or call ${o.business_phone}.` : "Questions? Just reply to this email.";
        const text = [`Hi ${first},`, "", `A quick reminder that ${o.business} is all set for ${o.title} tomorrow, ${date}${when ? ` ${when}` : ""}.`, "", contact, "", o.business].join("\n");
        const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:${BRAND_COLORS.ink}"><p>Hi ${esc(first)},</p>`
          + `<p>A quick reminder that ${esc(o.business)} is all set for <strong>${esc(o.title)}</strong> tomorrow, ${esc(date)}${when ? ` ${esc(when)}` : ""}.</p>`
          + `<p>${esc(contact)}</p><p>${esc(o.business)}</p></div>`;
        const msg = await base.query<{ id: string }>(
          `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'catering_reminder', $2, $3, $4) returning id`,
          [o.company_id, [o.customer_email], subject.slice(0, 300), `catering-reminder:${o.id}:${o.event_date}`]);
        const d = await deliverEach(opts.transport ?? getTransport(), [o.customer_email], { subject, text, html, tag: "catering_reminder", fromName: o.business, replyTo: o.business_email || undefined }, opts.backoffMs);
        await recordDelivery(base, msg.rows[0].id, d);
        if (d.delivered.length) customers++; else failures++;
      } catch (e) {
        failures++;
        console.error(`catering customer reminder ${o.id}: ${(e as Error).message}`);
      }
    }
  }
  return { team, customers, failures };
}
