import "server-only";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { appUrl } from "@/lib/auth/session";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { BRAND_COLORS } from "@/lib/brand";
import { UserError } from "./lists";

/**
 * How the rewards club is doing: who's been in this month, who keeps coming back, the most loyal,
 * and who hasn't been seen in a while, with a "we miss you" email offer to bring them back. A member
 * gets that email at most once a month, and never after stopping emails.
 */

export const LAPSED_DAYS = 60, MISS_YOU_GAP_DAYS = 30;
export type InsightMember = { id: string; name: string; email: string | null; visits: number; last_visit_at: string | null; created_at: string; missed_sent_at: string | null; can_email: boolean };
export type Insights = {
  members: number; active_30: number; returning_30: number; new_30: number; visits_30: number; visits_prev_30: number;
  top: InsightMember[]; lapsed: InsightMember[]; lapsed_emailable: number;
};

const MEMBER = `m.id, m.name, m.email, m.last_visit_at::text, m.created_at::text, m.missed_sent_at::text,
                (m.email is not null and m.emails_ok and (m.missed_sent_at is null or m.missed_sent_at < now() - make_interval(days => ${MISS_YOU_GAP_DAYS}))) as can_email`;

export async function rewardsInsights(db: Queryable, companyId: string): Promise<Insights> {
  // a visit: a day with a punch or a treat
  const s = (await db.query<{ members: number; active_30: number; returning_30: number; new_30: number; visits_30: number; visits_prev_30: number }>(
    `with days as (select member_id, date_trunc('day', created_at) as d from rewards_events where company_id = $1 and kind <> 'joined' group by 1, 2)
     select (select count(*)::int from rewards_members where company_id = $1) as members,
            (select count(distinct member_id)::int from days where d > now() - interval '30 days') as active_30,
            (select count(*)::int from (select member_id from days where d > now() - interval '30 days' group by 1 having count(*) >= 2) x) as returning_30,
            (select count(*)::int from rewards_members where company_id = $1 and created_at > now() - interval '30 days') as new_30,
            (select count(*)::int from days where d > now() - interval '30 days') as visits_30,
            (select count(*)::int from days where d <= now() - interval '30 days' and d > now() - interval '60 days') as visits_prev_30`, [companyId])).rows[0];
  const top = (await db.query<InsightMember>(
    `select ${MEMBER}, count(distinct date_trunc('day', e.created_at))::int as visits
       from rewards_members m join rewards_events e on e.member_id = m.id and e.kind <> 'joined' and e.created_at > now() - interval '90 days'
      where m.company_id = $1 group by m.id order by visits desc, m.last_visit_at desc nulls last limit 10`, [companyId])).rows;
  const lapsed = (await db.query<InsightMember>(
    `select ${MEMBER}, 0 as visits from rewards_members m
      where m.company_id = $1 and coalesce(m.last_visit_at, m.created_at) < now() - make_interval(days => $2)
      order by coalesce(m.last_visit_at, m.created_at) desc limit 200`, [companyId, LAPSED_DAYS])).rows;
  return { ...s, top, lapsed, lapsed_emailable: lapsed.filter((m) => m.can_email).length };
}

export const missYouInput = z.object({
  offer: z.string().trim().min(3, "Say what they get, like a free topping").max(200),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the last day"),
  memberIds: z.array(z.string().uuid()).min(1, "Choose who to send it to").max(200),
});
const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** the offer, by email, to lapsed members who may be emailed. Each is marked first, so nobody gets it twice */
export async function sendMissYou(db: Queryable, base: BaseDb, companyId: string, today: string, raw: z.input<typeof missYouInput>, deps: { transport?: Transport; backoffMs?: number[] } = {}): Promise<{ sent: number; skipped: number }> {
  const v = missYouInput.parse(raw);
  if (v.until < today) throw new UserError("Choose a day from today on", "until");
  const co = (await db.query<{ name: string; email: string | null }>(`select name, settings->>'email' as email from companies where id = $1`, [companyId])).rows[0];
  // marked through the signed-in user's own access, so only their company's members can be chosen
  const due = (await db.query<{ id: string; name: string; email: string; card_code: string }>(
    `update rewards_members m set missed_sent_at = now()
      where m.company_id = $1 and m.id = any($2::uuid[]) and m.email is not null and m.emails_ok
        and (m.missed_sent_at is null or m.missed_sent_at < now() - make_interval(days => $3))
        and coalesce(m.last_visit_at, m.created_at) < now() - make_interval(days => $4)
      returning m.id, m.name, m.email, m.card_code`, [companyId, v.memberIds, MISS_YOU_GAP_DAYS, LAPSED_DAYS])).rows;
  const until = new Date(`${v.until}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  let sent = 0;
  for (const m of due) {
    try {
      const first = m.name.split(/\s+/)[0];
      const url = `${appUrl()}/card/${m.card_code}`;
      const subject = `We miss you at ${co.name}`;
      const text = [`Hi ${first},`, "", `It’s been a while! Come by for ${v.offer}, through ${until}. Just show your rewards card at the counter.`, "", url, "", `To stop emails from ${co.name}, open your card and tap “Stop emails”.`].join("\n");
      const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:${BRAND_COLORS.ink}"><p>Hi ${esc(first)},</p>`
        + `<p>It’s been a while! Come by for <strong>${esc(v.offer)}</strong>, through ${esc(until)}. Just show your rewards card at the counter.</p>`
        + `<p><a href="${esc(url)}" style="display:inline-block;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};padding:10px 18px;border-radius:8px;text-decoration:none">Open my card</a></p>`
        + `<p style="color:${BRAND_COLORS.muted};font-size:14px">To stop emails, open your card and tap “Stop emails”.</p></div>`;
      const msg = await base.query<{ id: string }>(
        `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'rewards_missyou', $2, $3, $4) returning id`,
        [companyId, [m.email], subject.slice(0, 300), `rewards-missyou:${m.id}:${today}`]);
      const d = await deliverEach(deps.transport ?? getTransport(), [m.email], { subject, text, html, tag: "rewards_missyou", fromName: co.name, replyTo: co.email || undefined }, deps.backoffMs);
      await recordDelivery(base, msg.rows[0].id, d);
      if (d.delivered.length) sent++;
    } catch (e) {
      console.error(`miss-you email ${m.id}: ${(e as Error).message}`);
    }
  }
  return { sent, skipped: v.memberIds.length - due.length };
}
