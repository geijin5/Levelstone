import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Db, Queryable } from "@/lib/db/core";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { appUrl } from "@/lib/auth/session";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { BRAND_COLORS } from "@/lib/brand";
import { companyToday } from "./company";
import { UserError } from "./lists";
import { normalizePhone } from "@/lib/phone";

/**
 * The rewards club: customers sign up on their phone (from a QR code at the counter or the website)
 * and get a card at /card/<code> with a QR code. Staff scan it: a punch for each visit, a free treat
 * after so many, and a birthday treat in the days around their birthday, which is emailed to them.
 * A birthday is a month and a day, never a year.
 */

const token = () => randomBytes(18).toString("base64url");
const escapeHtml = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export type Program = { token: string; enabled: boolean; punches_needed: number; reward: string; birthday_enabled: boolean; birthday_reward: string };

export async function rewardsProgram(db: Queryable, companyId: string): Promise<Program | null> {
  return (await db.query<Program>(`select token, enabled, punches_needed, reward, birthday_enabled, birthday_reward from rewards_programs where company_id = $1`, [companyId])).rows[0] ?? null;
}
export async function turnOnRewards(db: Queryable, companyId: string): Promise<void> {
  await db.query(`insert into rewards_programs (company_id, token) values ($1,$2) on conflict (company_id) do update set enabled = true`, [companyId, token()]);
}
export const programInput = z.object({
  punchesNeeded: z.coerce.number({ message: "Give a number" }).int().min(2, "At least 2").max(50, "50 at most"),
  reward: z.string().trim().min(1, "Say what they get").max(80),
  birthdayEnabled: z.boolean(),
  birthdayReward: z.string().trim().max(80).optional().transform((v) => v || "a free kids cone"),
});
export async function saveProgram(db: Queryable, companyId: string, raw: z.input<typeof programInput>): Promise<void> {
  const v = programInput.parse(raw);
  await db.query(`update rewards_programs set punches_needed = $2, reward = $3, birthday_enabled = $4, birthday_reward = $5 where company_id = $1`,
    [companyId, v.punchesNeeded, v.reward, v.birthdayEnabled, v.birthdayReward]);
}
export async function setRewardsEnabled(db: Queryable, companyId: string, enabled: boolean): Promise<void> {
  await db.query(`update rewards_programs set enabled = $2 where company_id = $1`, [companyId, enabled]);
}
export async function newSignupLink(db: Queryable, companyId: string): Promise<void> {
  await db.query(`update rewards_programs set token = $2 where company_id = $1`, [companyId, token()]);
}

// ── birthdays ───────────────────────────────────────────────────────────────────────────────

export const BIRTHDAY_BEFORE = 3, BIRTHDAY_AFTER = 7;
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** a birthday in a year (February 29th is the 28th in other years) */
function birthdayIn(year: number, month: number, day: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return iso(year, month, Math.min(day, last));
}
/** the birthday treat's days around today, if today is in them: from 3 days before to 7 after */
export function birthdayWindow(today: string, month: number | null, day: number | null): { year: number; from: string; to: string; date: string } | null {
  if (!month || !day) return null;
  const y = Number(today.slice(0, 4));
  for (const year of [y - 1, y, y + 1]) {
    const date = birthdayIn(year, month, day), from = addDays(date, -BIRTHDAY_BEFORE), to = addDays(date, BIRTHDAY_AFTER);
    if (today >= from && today <= to) return { year, from, to, date };
  }
  return null;
}

// ── the public side: signing up, and the card ───────────────────────────────────────────────

export type PublicProgram = { business: string; punches_needed: number; reward: string; birthday_enabled: boolean; birthday_reward: string; shops: { id: string; name: string }[] };
export async function publicProgram(base: Queryable, tok: string): Promise<PublicProgram | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(tok)) return null;
  const p = (await base.query<Omit<PublicProgram, "shops"> & { company_id: string }>(
    `select p.company_id, c.name as business, p.punches_needed, p.reward, p.birthday_enabled, p.birthday_reward
       from rewards_programs p join companies c on c.id = p.company_id where p.token = $1 and p.enabled`, [tok])).rows[0];
  if (!p) return null;
  const shops = (await base.query<{ id: string; name: string }>(`select id, name from locations where company_id = $1 and is_active order by name`, [p.company_id])).rows;
  const { company_id: _, ...rest } = p;
  return { ...rest, shops };
}

const optNum = (min: number, max: number) => z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(min).max(max).nullable()).optional().transform((v) => v ?? null);
export const joinInput = z.object({
  token: z.string().min(1),
  name: z.string().trim().min(1, "Tell us your name").max(80),
  email: z.string().trim().toLowerCase().email("Give an email we can send your card to").max(254),
  /** so the counter finds the card by number at checkout (Square) */
  phone: z.string().max(30).optional().transform((v, ctx) => {
    if (!v?.trim()) return null;
    const n = normalizePhone(v);
    if (!n) { ctx.addIssue({ code: "custom", message: "Enter a mobile number like (555) 123-4567" }); return z.NEVER; }
    return n;
  }),
  birthMonth: optNum(1, 12),
  birthDay: optNum(1, 31),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional()).transform((v) => v ?? null),
  website: z.string().optional(),   // a field people can't see: only bots fill it in
}).superRefine((v, ctx) => {
  if ((v.birthMonth == null) !== (v.birthDay == null)) ctx.addIssue({ code: "custom", path: [v.birthMonth == null ? "birthMonth" : "birthDay"], message: "Give the month and the day, or neither" });
  if (v.birthMonth && v.birthDay && v.birthDay > new Date(Date.UTC(2024, v.birthMonth, 0)).getUTCDate()) ctx.addIssue({ code: "custom", path: ["birthDay"], message: "That month doesn’t have that many days" });
});

type Deps = { transport?: Transport; backoffMs?: number[] };

/** a new member (and their card by email), or, for someone who's already a member, their card again by email */
export async function joinRewards(base: BaseDb, raw: z.input<typeof joinInput>, ip: string, deps: Deps = {}): Promise<{ status: "joined"; code: string } | { status: "exists" } | { status: "ignored" }> {
  const v = joinInput.parse(raw);
  const p = (await base.query<{ company_id: string; business: string; punches_needed: number; reward: string }>(
    `select p.company_id, c.name as business, p.punches_needed, p.reward from rewards_programs p join companies c on c.id = p.company_id where p.token = $1 and p.enabled`, [v.token])).rows[0];
  if (!p) throw new UserError("Sign-ups are closed right now. Ask at the counter.");
  if (v.website) return { status: "ignored" };
  await hit(base, LIMITS.rewardsPerIp(ip));
  await hit(base, LIMITS.rewardsPerProgram(p.company_id));
  if (v.locationId && !(await base.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, p.company_id])).rows.length) throw new UserError("Choose a shop", "locationId");
  const old = (await base.query<{ card_code: string; name: string }>(`select card_code, name from rewards_members where company_id = $1 and lower(email) = $2`, [p.company_id, v.email])).rows[0];
  // joined at the Square register with only their number: this sign-up is theirs, so it fills in that card
  const fromRegister = !old && v.phone ? (await base.query<{ id: string; card_code: string }>(
    `update rewards_members set email = $3, name = $4, birth_month = coalesce(birth_month, $5), birth_day = coalesce(birth_day, $6), location_id = coalesce(location_id, $7)
      where company_id = $1 and phone = $2 and email is null returning id, card_code`, [p.company_id, v.phone, v.email, v.name, v.birthMonth, v.birthDay, v.locationId])).rows[0] : undefined;
  if (fromRegister) {
    await sendCardEmail(base, p.company_id, p.business, v.email, v.name, fromRegister.card_code, true, deps).catch((e: Error) => console.error(`rewards card email: ${e.message}`));
    return { status: "joined", code: fromRegister.card_code };
  }
  if (old) {
    await sendCardEmail(base, p.company_id, p.business, v.email, old.name, old.card_code, false, deps).catch((e: Error) => console.error(`rewards card email: ${e.message}`));
    return { status: "exists" };
  }
  const code = token();
  const id = (await base.query<{ id: string }>(
    `insert into rewards_members (company_id, card_code, name, email, birth_month, birth_day, location_id, phone)
     values ($1,$2,$3,$4,$5,$6,$7, case when exists (select 1 from rewards_members where company_id = $1 and phone = $8) then null else $8 end) returning id`,
    [p.company_id, code, v.name, v.email, v.birthMonth, v.birthDay, v.locationId, v.phone])).rows[0].id;
  await base.query(`insert into rewards_events (company_id, member_id, kind, qty, location_id) values ($1,$2,'joined',0,$3)`, [p.company_id, id, v.locationId]);
  await sendCardEmail(base, p.company_id, p.business, v.email, v.name, code, true, deps).catch((e: Error) => console.error(`rewards card email: ${e.message}`));
  return { status: "joined", code };
}

export async function sendCardEmail(base: BaseDb, companyId: string, business: string, to: string, name: string, code: string, fresh: boolean, deps: Deps): Promise<void> {
  const url = `${appUrl()}/card/${code}`;
  const subject = fresh ? `Your ${business} rewards card` : `Your ${business} rewards card, again`;
  const first = name.split(/\s+/)[0];
  const text = [`Hi ${first},`, "", fresh ? `Welcome to the ${business} rewards club! Here’s your card. Show it at the counter each visit.` : "Here’s the link to your rewards card.", "", url, "",
    "Tip: open it on your phone and add it to your Home Screen, so it’s always there.", "", `To stop emails from ${business}, open your card and tap “Stop emails”.`].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:${BRAND_COLORS.ink}"><p>Hi ${escapeHtml(first)},</p>`
    + `<p>${fresh ? `Welcome to the ${escapeHtml(business)} rewards club! Here’s your card. Show it at the counter each visit.` : "Here’s the link to your rewards card."}</p>`
    + `<p><a href="${escapeHtml(url)}" style="display:inline-block;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};padding:10px 18px;border-radius:8px;text-decoration:none">Open my card</a></p>`
    + `<p style="color:${BRAND_COLORS.muted};font-size:14px">Tip: open it on your phone and add it to your Home Screen. To stop emails, open your card and tap “Stop emails”.</p></div>`;
  const msg = await base.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'rewards_card', $2, $3, $4) returning id`,
    [companyId, [to], subject.slice(0, 300), `rewards-card:${code}:${Date.now()}`]);
  const d = await deliverEach(deps.transport ?? getTransport(), [to], { subject, text, html, tag: "rewards_card", fromName: business }, deps.backoffMs);
  await recordDelivery(base, msg.rows[0].id, d);
}

export type PublicCard = {
  business: string; first_name: string; punches: number; needed: number; free_waiting: number; reward: string;
  birthday: { reward: string; from: string; to: string } | null; has_birthday: boolean; emails_ok: boolean; enabled: boolean;
};
export async function publicCard(base: Queryable, code: string): Promise<PublicCard | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return null;
  const m = (await base.query<{ business: string; timezone: string; name: string; punches: number; needed: number; free_waiting: number; reward: string; birthday_enabled: boolean; birthday_reward: string; birth_month: number | null; birth_day: number | null; birthday_used_year: number | null; emails_ok: boolean; enabled: boolean }>(
    `select c.name as business, c.timezone, m.name, m.punches, p.punches_needed as needed, m.free_waiting, p.reward, p.birthday_enabled, p.birthday_reward,
            m.birth_month, m.birth_day, m.birthday_used_year, m.emails_ok, p.enabled
       from rewards_members m join rewards_programs p on p.company_id = m.company_id join companies c on c.id = m.company_id where m.card_code = $1`, [code])).rows[0];
  if (!m) return null;
  const w = m.birthday_enabled ? birthdayWindow(companyToday({ timezone: m.timezone }), m.birth_month, m.birth_day) : null;
  return {
    business: m.business, first_name: m.name.split(/\s+/)[0], punches: m.punches, needed: m.needed, free_waiting: m.free_waiting, reward: m.reward,
    birthday: w && m.birthday_used_year !== w.year ? { reward: m.birthday_reward, from: w.from, to: w.to } : null,
    has_birthday: m.birth_month != null, emails_ok: m.emails_ok, enabled: m.enabled,
  };
}
export async function stopRewardsEmails(base: Queryable, code: string): Promise<void> {
  await base.query(`update rewards_members set emails_ok = false where card_code = $1`, [code]);
}

// ── at the counter ──────────────────────────────────────────────────────────────────────────

export const UNDO_MINUTES = 30;

export type MemberRow = { id: string; name: string; email: string | null; phone: string | null; punches: number; free_waiting: number; last_visit_at: string | null; created_at: string };
export type Member = MemberRow & {
  square_linked: boolean; square_status: string | null;
  card_code: string; birth_month: number | null; birth_day: number | null; birthday_used_year: number | null; emails_ok: boolean;
  birthday: { year: number; from: string; to: string; used: boolean } | null;
  events: { id: string; kind: string; qty: number; created_at: string; by: string | null; mine: boolean; recent: boolean; square: boolean }[];
};

export async function findMembers(db: Queryable, companyId: string, q: string, limit = 25): Promise<MemberRow[]> {
  const s = q.trim();
  return (await db.query<MemberRow>(
    `select id, name, email, phone, punches, free_waiting, last_visit_at::text, created_at::text from rewards_members
      where company_id = $1 and ($2 = '' or name ilike '%' || $2 || '%' or email ilike '%' || $2 || '%'
             or (length($4) >= 4 and regexp_replace(coalesce(phone, ''), '\D', '', 'g') like '%' || $4 || '%'))
      order by ($2 = '') desc, last_visit_at desc nulls last, created_at desc limit $3`, [companyId, s.replace(/[%_\\]/g, (c) => `\\${c}`), limit, s.replace(/\D/g, "")])).rows;
}
/** the card's code, from a scanned QR code (the card's address) or typed */
export function codeFromScan(text: string): string | null {
  const m = text.trim().match(/(?:\/card\/)?([A-Za-z0-9_-]{16,64})\/?(?:[?#].*)?$/);
  return m ? m[1] : null;
}
export async function memberIdByCode(db: Queryable, companyId: string, code: string): Promise<string | null> {
  return (await db.query<{ id: string }>(`select id from rewards_members where company_id = $1 and card_code = $2`, [companyId, code])).rows[0]?.id ?? null;
}
export async function getMember(db: Queryable, companyId: string, id: string, today: string, userId: string): Promise<Member | null> {
  const m = (await db.query<Omit<Member, "birthday" | "events">>(
    `select id, name, email, phone, punches, free_waiting, last_visit_at::text, created_at::text, card_code, birth_month, birth_day, birthday_used_year, emails_ok,
            square_customer_id is not null as square_linked, square_status
       from rewards_members where id = $1 and company_id = $2`, [id, companyId])).rows[0];
  if (!m) return null;
  const p = await rewardsProgram(db, companyId);
  const w = p?.birthday_enabled ? birthdayWindow(today, m.birth_month, m.birth_day) : null;
  const events = (await db.query<{ id: string; kind: string; qty: number; created_at: string; created_by: string | null; recent: boolean; square: boolean }>(
    `select id, kind, qty, created_at::text, created_by, created_at > now() - make_interval(mins => $2) as recent, external_ref is not null as square
       from rewards_events where member_id = $1 order by created_at desc limit 12`, [id, UNDO_MINUTES])).rows;
  return {
    ...m, birthday: w ? { year: w.year, from: w.from, to: w.to, used: m.birthday_used_year === w.year } : null,
    events: events.map((e) => ({ id: e.id, kind: e.kind, qty: e.qty, created_at: e.created_at, by: e.created_by, mine: e.created_by === userId, recent: e.recent, square: e.square })),
  };
}

type Ctx = { db: Db; companyId: string; userId: string; locationId?: string | null };
type TxCtx = Omit<Ctx, "db"> & { db: Queryable };
async function lockMember(db: Queryable, companyId: string, id: string) {
  const m = (await db.query<{ punches: number; free_waiting: number; birthday_used_year: number | null; birth_month: number | null; birth_day: number | null }>(
    `select punches, free_waiting, birthday_used_year, birth_month, birth_day from rewards_members where id = $1 and company_id = $2 for update`, [id, companyId])).rows[0];
  if (!m) throw new UserError("That card is no longer in the club");
  return m;
}
async function logEvent(c: TxCtx, id: string, kind: string, qty: number, before: { punches: number; free_waiting: number; birthday_used_year: number | null }) {
  await c.db.query(
    `insert into rewards_events (company_id, member_id, kind, qty, location_id, created_by, before_punches, before_free, before_birthday_year) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [c.companyId, id, kind, qty, c.locationId ?? null, c.userId, before.punches, before.free_waiting, before.birthday_used_year]);
}

/** a punch for each item bought; every `punches_needed` makes a free treat */
export async function punchCard(ctx: Ctx, id: string, n: number): Promise<{ earned: number; punches: number; free_waiting: number }> {
  if (!Number.isInteger(n) || n < 1 || n > 20) throw new UserError("Give 1 to 20 punches");
  const p = await rewardsProgram(ctx.db, ctx.companyId);
  if (!p) throw new UserError("Turn on the rewards club first");
  return ctx.db.transaction(async (db) => {
  const c = { ...ctx, db };
  const m = await lockMember(c.db, c.companyId, id);
  const total = m.punches + n, earned = Math.floor(total / p.punches_needed);
  const r = (await c.db.query<{ punches: number; free_waiting: number }>(
    `update rewards_members set punches = $3, free_waiting = free_waiting + $4, last_visit_at = now() where id = $1 and company_id = $2 returning punches, free_waiting`,
    [id, c.companyId, total % p.punches_needed, earned])).rows[0];
  await logEvent(c, id, "punch", n, m);
  return { earned, ...r };
  });
}
export async function giveFreeTreat(ctx: Ctx, id: string): Promise<void> {
  return ctx.db.transaction(async (db) => {
  const c = { ...ctx, db };
  const m = await lockMember(c.db, c.companyId, id);
  if (m.free_waiting < 1) throw new UserError("There’s no free treat on this card yet");
  await c.db.query(`update rewards_members set free_waiting = free_waiting - 1, last_visit_at = now() where id = $1 and company_id = $2`, [id, c.companyId]);
  await logEvent(c, id, "free_used", 1, m);
  });
}
export async function giveBirthdayTreat(ctx: Ctx, id: string, today: string): Promise<void> {
  const p = await rewardsProgram(ctx.db, ctx.companyId);
  return ctx.db.transaction(async (db) => {
  const c = { ...ctx, db };
  const m = await lockMember(c.db, c.companyId, id);
  const w = p?.birthday_enabled ? birthdayWindow(today, m.birth_month, m.birth_day) : null;
  if (!w) throw new UserError("It isn’t their birthday treat time");
  if (m.birthday_used_year === w.year) throw new UserError("They’ve had this year’s birthday treat");
  await c.db.query(`update rewards_members set birthday_used_year = $3, last_visit_at = now() where id = $1 and company_id = $2`, [id, c.companyId, w.year]);
  await logEvent(c, id, "birthday_used", 1, m);
  });
}
/** undoes your own last change to a card, if it's the card's last change and recent */
export async function undoLast(ctx: Ctx, id: string): Promise<string> {
  return ctx.db.transaction(async (db) => {
  const c = { ...ctx, db };
  await lockMember(c.db, c.companyId, id);
  const e = (await c.db.query<{ id: string; kind: string; created_by: string | null; recent: boolean; before_punches: number; before_free: number; before_birthday_year: number | null }>(
    `select id, kind, created_by, created_at > now() - make_interval(mins => $3) as recent, before_punches, before_free, before_birthday_year
       from rewards_events where member_id = $1 and company_id = $2 order by created_at desc limit 1`, [id, c.companyId, UNDO_MINUTES])).rows[0];
  if (!e || e.kind === "joined") throw new UserError("There’s nothing to undo");
  if (e.created_by !== c.userId || !e.recent) throw new UserError(`You can undo only your own change, within ${UNDO_MINUTES} minutes`);
  await c.db.query(`update rewards_members set punches = $3, free_waiting = $4, birthday_used_year = $5 where id = $1 and company_id = $2`,
    [id, c.companyId, e.before_punches, e.before_free, e.before_birthday_year]);
  await c.db.query(`delete from rewards_events where id = $1`, [e.id]);
  return e.kind;
  });
}
/** the counter adds or changes a member's mobile number */
export async function setMemberPhone(db: Queryable, companyId: string, id: string, raw: string): Promise<string | null> {
  const phone = raw.trim() ? normalizePhone(raw) : null;
  if (raw.trim() && !phone) throw new UserError("Enter a mobile number like (555) 123-4567", "phone");
  if (phone && (await db.query(`select 1 from rewards_members where company_id = $1 and phone = $2 and id <> $3`, [companyId, phone, id])).rows.length)
    throw new UserError("Another card has that number", "phone");
  // a new number: look for them in Square again
  const r = await db.query(`update rewards_members set phone = $3, square_customer_id = case when phone is distinct from $3 then null else square_customer_id end,
                              square_status = case when phone is distinct from $3 then null else square_status end
                             where id = $1 and company_id = $2 returning id`, [id, companyId, phone]);
  if (!r.rows.length) throw new UserError("That card is no longer in the club");
  return phone;
}
export async function removeMember(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from rewards_members where id = $1 and company_id = $2`, [id, companyId]);
}

export async function rewardsStats(db: Queryable, companyId: string, since: string): Promise<{ members: number; joined: number; visits: number; treats: number }> {
  return (await db.query<{ members: number; joined: number; visits: number; treats: number }>(
    `select (select count(*)::int from rewards_members where company_id = $1) as members,
            (select count(*)::int from rewards_members where company_id = $1 and created_at >= $2::date) as joined,
            (select count(*)::int from rewards_events where company_id = $1 and kind = 'punch' and created_at >= $2::date) as visits,
            (select count(*)::int from rewards_events where company_id = $1 and kind in ('free_used','birthday_used') and created_at >= $2::date) as treats`, [companyId, since])).rows[0];
}

// ── the daily job: birthday emails ─────────────────────────────────────────────────────────

/** emails each member's birthday treat once a year, in the days before their birthday */
export async function runBirthdays(base: BaseDb, opts: { now?: Date } & Deps = {}): Promise<{ sent: number; failures: number }> {
  const now = opts.now ?? new Date();
  const progs = (await base.query<{ company_id: string; business: string; timezone: string; birthday_reward: string }>(
    `select p.company_id, c.name as business, c.timezone, p.birthday_reward from rewards_programs p join companies c on c.id = p.company_id
      where p.enabled and p.birthday_enabled`)).rows;
  let sent = 0, failures = 0;
  for (const p of progs) {
    const today = companyToday({ timezone: p.timezone }, now);
    const months = [...new Set([Number(today.slice(5, 7)), Number(addDays(today, BIRTHDAY_BEFORE).slice(5, 7))])];
    const due = (await base.query<{ id: string; name: string; email: string; card_code: string; birth_month: number; birth_day: number; birthday_sent_year: number | null }>(
      `select id, name, email, card_code, birth_month, birth_day, birthday_sent_year from rewards_members
        where company_id = $1 and emails_ok and email is not null and birth_month = any($2::int[])`, [p.company_id, months])).rows;
    for (const m of due) {
      const w = birthdayWindow(today, m.birth_month, m.birth_day);
      if (!w || today > w.date || m.birthday_sent_year === w.year) continue;   // from 3 days before, up to the day itself
      // marked first, so a failed or repeated run never sends twice
      const claimed = (await base.query(`update rewards_members set birthday_sent_year = $2 where id = $1 and birthday_sent_year is distinct from $2 returning id`, [m.id, w.year])).rows.length;
      if (!claimed) continue;
      try {
        const url = `${appUrl()}/card/${m.card_code}`;
        const first = m.name.split(/\s+/)[0];
        const until = new Date(`${w.to}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
        const subject = `A birthday treat from ${p.business}`;
        const text = [`Happy birthday, ${first}!`, "", `Come by for ${p.birthday_reward}, on us. Show your rewards card at the counter any day through ${until}.`, "", url, "", `To stop emails from ${p.business}, open your card and tap “Stop emails”.`].join("\n");
        const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:${BRAND_COLORS.ink}"><p style="font-size:20px"><strong>Happy birthday, ${escapeHtml(first)}!</strong></p>`
          + `<p>Come by for ${escapeHtml(p.birthday_reward)}, on us. Show your rewards card at the counter any day through ${escapeHtml(until)}.</p>`
          + `<p><a href="${escapeHtml(url)}" style="display:inline-block;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};padding:10px 18px;border-radius:8px;text-decoration:none">Open my card</a></p>`
          + `<p style="color:${BRAND_COLORS.muted};font-size:14px">To stop emails, open your card and tap “Stop emails”.</p></div>`;
        const msg = await base.query<{ id: string }>(
          `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'rewards_birthday', $2, $3, $4) returning id`,
          [p.company_id, [m.email], subject.slice(0, 300), `rewards-birthday:${m.id}:${w.year}`]);
        const d = await deliverEach(opts.transport ?? getTransport(), [m.email], { subject, text, html, tag: "rewards_birthday", fromName: p.business }, opts.backoffMs);
        await recordDelivery(base, msg.rows[0].id, d);
        if (d.delivered.length) sent++; else failures++;
      } catch (e) {
        failures++;
        console.error(`birthday email ${m.id}: ${(e as Error).message}`);
      }
    }
  }
  return { sent, failures };
}
