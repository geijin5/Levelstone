import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import QRCode from "qrcode";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { UserError } from "./lists";

/**
 * Customer feedback: a public page for each shop, reached from a QR code at the counter. Customers
 * vote in the flavor poll (or suggest their own flavor) and say how their visit was. Nothing is
 * asked of them but the answer; a name and a way to reply are optional.
 */

export type FeedbackPage = { id: string; location_id: string | null; location: string | null; token: string; enabled: boolean };

export async function feedbackPages(db: Queryable, companyId: string): Promise<FeedbackPage[]> {
  return (await db.query<FeedbackPage>(
    `select p.id, p.location_id, l.name as location, p.token, p.enabled from feedback_pages p left join locations l on l.id = p.location_id
      where p.company_id = $1 order by l.name nulls first`, [companyId])).rows;
}

/** a page for each shop (or one for the business when there are no shops), made the first time */
export async function turnOnFeedback(db: Queryable, companyId: string): Promise<number> {
  const locs = (await db.query<{ id: string }>(`select id from locations where company_id = $1 and is_active order by name`, [companyId])).rows.map((l) => l.id as string | null);
  let made = 0;
  for (const loc of locs.length ? locs : [null]) {
    const r = await db.query(
      `insert into feedback_pages (company_id, location_id, token) values ($1,$2,$3)
       on conflict (company_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set enabled = true returning (xmax = 0) as made`,
      [companyId, loc, randomBytes(18).toString("base64url")]);
    if ((r.rows[0] as { made: boolean }).made) made++;
  }
  return made;
}
export async function setFeedbackEnabled(db: Queryable, companyId: string, pageId: string, enabled: boolean): Promise<void> {
  await db.query(`update feedback_pages set enabled = $3 where id = $1 and company_id = $2`, [pageId, companyId, enabled]);
}
export async function newFeedbackLink(db: Queryable, companyId: string, pageId: string): Promise<void> {
  await db.query(`update feedback_pages set token = $3 where id = $1 and company_id = $2`, [pageId, companyId, randomBytes(18).toString("base64url")]);
}

/** the QR code for a link, as an SVG drawing */
export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
}

// ── polls ─────────────────────────────────────────────────────────────────────────────────────

export const pollInput = z.object({
  question: z.string().trim().min(1, "Ask a question").max(120),
  options: z.array(z.string().trim().max(60)).transform((l) => [...new Set(l.filter(Boolean))]).pipe(z.array(z.string()).min(2, "Give at least two flavors to choose from").max(12, "Twelve flavors at most")),
  allowIdeas: z.boolean().default(true),
});

/** opens a new poll, closing the one before */
export async function openPoll(db: Queryable, companyId: string, raw: z.input<typeof pollInput>): Promise<string> {
  const v = pollInput.parse(raw);
  await db.query(`update flavor_polls set closed_at = now() where company_id = $1 and closed_at is null`, [companyId]);
  const id = (await db.query<{ id: string }>(`insert into flavor_polls (company_id, question, allow_ideas) values ($1,$2,$3) returning id`, [companyId, v.question, v.allowIdeas])).rows[0].id;
  for (const [i, label] of v.options.entries()) await db.query(`insert into flavor_poll_options (poll_id, company_id, label, position) values ($1,$2,$3,$4)`, [id, companyId, label, i]);
  return id;
}
export async function closePoll(db: Queryable, companyId: string, pollId: string): Promise<void> {
  await db.query(`update flavor_polls set closed_at = now() where id = $1 and company_id = $2 and closed_at is null`, [pollId, companyId]);
}

export type PollResult = {
  id: string; question: string; allow_ideas: boolean; opened_at: string; closed_at: string | null;
  options: { id: string; label: string; votes: number }[]; ideas: { idea: string; votes: number }[]; total: number;
};
export async function pollResults(db: Queryable, companyId: string, pollId?: string): Promise<PollResult | null> {
  const p = (await db.query<Omit<PollResult, "options" | "ideas" | "total">>(
    `select id, question, allow_ideas, opened_at::text, closed_at::text from flavor_polls where company_id = $1 and ($2::uuid is null or id = $2)
      order by closed_at is null desc, opened_at desc limit 1`, [companyId, pollId ?? null])).rows[0];
  if (!p) return null;
  const options = (await db.query<{ id: string; label: string; votes: number }>(
    `select o.id, o.label, count(v.voter)::int as votes from flavor_poll_options o left join flavor_votes v on v.option_id = o.id
      where o.poll_id = $1 group by o.id order by votes desc, o.position`, [p.id])).rows;
  // ideas typed by customers, the same idea counted together however it's spelled in case
  const ideas = (await db.query<{ idea: string; votes: number }>(
    `select min(idea) as idea, count(*)::int as votes from flavor_votes where poll_id = $1 and idea is not null group by lower(trim(idea)) order by votes desc, 1 limit 30`, [p.id])).rows;
  return { ...p, options, ideas, total: options.reduce((x, o) => x + o.votes, 0) + ideas.reduce((x, i) => x + i.votes, 0) };
}
export async function pastPolls(db: Queryable, companyId: string): Promise<{ id: string; question: string; opened_at: string; closed_at: string; votes: number; winner: string | null }[]> {
  return (await db.query(
    `select p.id, p.question, p.opened_at::text, p.closed_at::text, (select count(*)::int from flavor_votes v where v.poll_id = p.id) as votes,
            (select o.label from flavor_poll_options o left join flavor_votes v on v.option_id = o.id where o.poll_id = p.id group by o.id order by count(v.voter) desc, o.position limit 1) as winner
       from flavor_polls p where p.company_id = $1 and p.closed_at is not null order by p.opened_at desc limit 20`, [companyId])).rows as never;
}

// ── the public page ───────────────────────────────────────────────────────────────────────────

export type PublicFeedback = { page_id: string; company_id: string; business: string; location_id: string | null; shop: string | null; poll: { id: string; question: string; allow_ideas: boolean; options: { id: string; label: string }[] } | null };

/** what the public page shows. Server only (base db); nothing private */
export async function publicFeedback(base: BaseDb, token: string): Promise<PublicFeedback | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const p = (await base.query<{ page_id: string; company_id: string; business: string; location_id: string | null; shop: string | null }>(
    `select p.id as page_id, p.company_id, c.name as business, p.location_id, l.name as shop from feedback_pages p join companies c on c.id = p.company_id
       left join locations l on l.id = p.location_id where p.token = $1 and p.enabled`, [token])).rows[0];
  if (!p) return null;
  const poll = (await base.query<{ id: string; question: string; allow_ideas: boolean }>(`select id, question, allow_ideas from flavor_polls where company_id = $1 and closed_at is null`, [p.company_id])).rows[0];
  const options = poll ? (await base.query<{ id: string; label: string }>(`select id, label from flavor_poll_options where poll_id = $1 order by position`, [poll.id])).rows : [];
  return { ...p, poll: poll ? { ...poll, options } : null };
}

export const submitInput = z.object({
  token: z.string().max(64),
  voter: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  optionId: z.string().uuid().optional().nullable(),
  idea: z.string().trim().max(60).optional().nullable(),
  rating: z.coerce.number().int().min(1).max(5).optional().nullable(),
  comment: z.string().trim().max(1000, "Keep it under 1,000 characters").optional().nullable(),
  name: z.string().trim().max(80).optional().nullable(),
  contact: z.string().trim().max(120).optional().nullable(),
  /** a field people can't see: a bot that fills it in is quietly ignored */
  website: z.string().max(200).optional().nullable(),
});

/** a customer's answers. Server only. Returns whether their vote counted (once per phone per poll) */
export async function submitFeedback(base: BaseDb, raw: z.input<typeof submitInput>, ip: string): Promise<{ voted: boolean; already: boolean; feedback: boolean }> {
  const v = submitInput.parse(raw);
  const page = await publicFeedback(base, v.token);
  if (!page) throw new UserError("This feedback page is closed.");
  if (v.website) return { voted: false, already: false, feedback: false };
  const vote = page.poll && (v.optionId || (page.poll.allow_ideas && v.idea));
  const said = v.rating != null || !!v.comment;
  if (!vote && !said) throw new UserError("Pick a flavor or tell us how we did.");
  await hit(base, LIMITS.feedbackPerIp(ip));
  await hit(base, LIMITS.feedbackPerPage(page.page_id));
  let voted = false, already = false;
  if (vote) {
    const option = v.optionId ? page.poll!.options.find((o) => o.id === v.optionId) : undefined;
    if (v.optionId && !option) throw new UserError("That flavor isn’t in the poll any more.");
    const r = await base.query(
      `insert into flavor_votes (poll_id, company_id, voter, option_id, idea, location_id) values ($1,$2,$3,$4,$5,$6) on conflict (poll_id, voter) do nothing returning poll_id`,
      [page.poll!.id, page.company_id, v.voter, option?.id ?? null, option ? null : v.idea || null, page.location_id]);
    voted = r.rows.length > 0; already = !voted;
  }
  if (said) {
    await base.query(`insert into feedback (company_id, location_id, rating, comment, name, contact) values ($1,$2,$3,$4,$5,$6)`,
      [page.company_id, page.location_id, v.rating ?? null, v.comment || null, v.name || null, v.contact || null]);
  }
  return { voted, already, feedback: said };
}

// ── reading it ────────────────────────────────────────────────────────────────────────────────

export type FeedbackRow = { id: string; location: string | null; rating: number | null; comment: string | null; name: string | null; contact: string | null; created_at: string; read: boolean };
export async function listFeedback(db: Queryable, companyId: string, a: { unread?: boolean; locationId?: string | null; limit?: number } = {}): Promise<FeedbackRow[]> {
  return (await db.query<FeedbackRow>(
    `select f.id, l.name as location, f.rating, f.comment, f.name, f.contact, f.created_at::text, f.read_at is not null as read
       from feedback f left join locations l on l.id = f.location_id
      where f.company_id = $1 and (not $2 or f.read_at is null) and ($3::uuid is null or f.location_id = $3)
      order by f.created_at desc limit $4`, [companyId, !!a.unread, a.locationId ?? null, a.limit ?? 200])).rows;
}
export async function markFeedbackRead(db: Queryable, companyId: string, ids: string[] | "all"): Promise<void> {
  if (ids === "all") await db.query(`update feedback set read_at = now() where company_id = $1 and read_at is null`, [companyId]);
  else await db.query(`update feedback set read_at = now() where company_id = $1 and id = any($2::uuid[]) and read_at is null`, [companyId, ids]);
}
export async function feedbackStats(db: Queryable, companyId: string, since: string): Promise<{ unread: number; ratings: number; average: number | null; by_shop: { location: string | null; ratings: number; average: number | null }[] }> {
  const unread = (await db.query<{ n: number }>(`select count(*)::int as n from feedback where company_id = $1 and read_at is null`, [companyId])).rows[0].n;
  const by = (await db.query<{ location: string | null; ratings: number; average: string | null }>(
    `select l.name as location, count(f.rating)::int as ratings, round(avg(f.rating), 1)::text as average from feedback f left join locations l on l.id = f.location_id
      where f.company_id = $1 and f.created_at >= $2 group by l.name order by l.name nulls first`, [companyId, since])).rows;
  const all = by.reduce((x, b) => x + b.ratings, 0);
  const sum = by.reduce((x, b) => x + (b.average ? Number(b.average) * b.ratings : 0), 0);
  return { unread, ratings: all, average: all ? Math.round((sum / all) * 10) / 10 : null, by_shop: by.map((b) => ({ ...b, average: b.average == null ? null : Number(b.average) })) };
}
