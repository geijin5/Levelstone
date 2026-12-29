import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { companyToday } from "./company";
import { notify } from "./alerts";
import { UserError } from "./lists";

/**
 * The catering request form on the business's own website. The page lives at /book/<token>; the
 * website shows it in a frame, or links to it. A request is only a request: nothing is booked, no
 * customer is made, until someone in the business books it.
 */

export type FormSettings = { token: string; enabled: boolean; note: string | null; per_day: number; show_booked: boolean };
export async function formSettings(db: Queryable, companyId: string): Promise<FormSettings | null> {
  return (await db.query<FormSettings>(`select token, enabled, note, per_day, show_booked from catering_forms where company_id = $1`, [companyId])).rows[0] ?? null;
}
/** a date with this many events (not cancelled) shows as booked on the form, and can't be asked for */
export async function saveBookedSettings(db: Queryable, companyId: string, perDay: number, showBooked: boolean): Promise<void> {
  const n = z.coerce.number().int().min(1, "At least 1").max(20, "20 at most").parse(perDay);
  await db.query(`update catering_forms set per_day = $2, show_booked = $3 where company_id = $1`, [companyId, n, showBooked]);
}
/** the days that are full, from today for 18 months. Dates only: never who or what */
export async function bookedDates(db: Queryable, companyId: string, today: string, perDay: number): Promise<string[]> {
  return (await db.query<{ d: string }>(
    `select event_date::text as d from catering_orders where company_id = $1 and status <> 'cancelled' and event_date >= $2::date and event_date < $2::date + interval '18 months'
      group by event_date having count(*) >= $3 order by 1`, [companyId, today, perDay])).rows.map((r) => r.d);
}
export async function turnOnForm(db: Queryable, companyId: string): Promise<void> {
  await db.query(`insert into catering_forms (company_id, token) values ($1,$2) on conflict (company_id) do update set enabled = true`, [companyId, randomBytes(18).toString("base64url")]);
}
export async function setFormEnabled(db: Queryable, companyId: string, enabled: boolean): Promise<void> {
  await db.query(`update catering_forms set enabled = $2 where company_id = $1`, [companyId, enabled]);
}
export async function newFormLink(db: Queryable, companyId: string): Promise<void> {
  await db.query(`update catering_forms set token = $2 where company_id = $1`, [companyId, randomBytes(18).toString("base64url")]);
}
export async function saveFormNote(db: Queryable, companyId: string, note: string): Promise<void> {
  const n = z.string().trim().max(500, "Keep it under 500 characters").parse(note);
  await db.query(`update catering_forms set note = $2 where company_id = $1`, [companyId, n || null]);
}

export type PublicForm = { company_id: string; business: string; timezone: string; note: string | null; shops: { id: string; name: string }[]; today: string; booked: string[]; show_booked: boolean };
/** what the public page shows. Server only (base db) */
export async function publicForm(base: BaseDb, token: string): Promise<PublicForm | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const f = (await base.query<{ company_id: string; business: string; timezone: string; note: string | null; per_day: number; show_booked: boolean }>(
    `select f.company_id, c.name as business, c.timezone, f.note, f.per_day, f.show_booked from catering_forms f join companies c on c.id = f.company_id where f.token = $1 and f.enabled`, [token])).rows[0];
  if (!f) return null;
  const shops = (await base.query<{ id: string; name: string }>(`select id, name from locations where company_id = $1 and is_active order by name`, [f.company_id])).rows;
  const today = companyToday({ timezone: f.timezone });
  const { per_day, ...rest } = f;
  return { ...rest, shops, today, booked: f.show_booked ? await bookedDates(base, f.company_id, today, per_day) : [] };
}

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
export const requestInput = z.object({
  token: z.string().max(64),
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z.string().trim().toLowerCase().max(254).optional().nullable().transform((v) => v || null)
    .refine((v) => !v || z.string().email().safeParse(v).success, "Enter a valid email"),
  phone: opt(40),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date"),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).or(z.literal("")).optional().nullable().transform((v) => v || null),
  place: opt(300),
  guests: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number({ message: "Enter a number of guests" }).int("Enter a whole number of guests").min(1).max(100000).nullable()).optional(),
  details: opt(2000),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid("Choose a shop").nullable().optional()).transform((v) => v ?? null),
  /** hidden from people; bots fill it in */
  website: z.string().max(200).optional().nullable(),
}).refine((v) => v.email || v.phone, { message: "Leave an email or a phone number so we can reply", path: ["email"] });

/** a request from the website. Server only */
export async function submitRequest(base: BaseDb, raw: z.input<typeof requestInput>, ip: string, deps: Parameters<typeof notify>[4] = {}): Promise<{ ok: true }> {
  const v = requestInput.parse(raw);
  const f = await publicForm(base, v.token);
  if (!f) throw new UserError("This form is closed. Call or message the shop instead.");
  if (v.website) return { ok: true };
  if (v.eventDate < f.today) throw new UserError("Choose a date that hasn’t passed", "eventDate");
  if (v.eventDate > `${Number(f.today.slice(0, 4)) + 2}${f.today.slice(4)}`) throw new UserError("Choose a date in the next two years", "eventDate");
  if (v.locationId && !f.shops.some((s) => s.id === v.locationId)) throw new UserError("Choose a shop", "locationId");
  if (f.show_booked && f.booked.includes(v.eventDate)) throw new UserError("We’re booked that day. Choose another date, or call us.", "eventDate");
  await hit(base, LIMITS.requestPerIp(ip));
  await hit(base, LIMITS.requestPerForm(f.company_id));
  await base.query(
    `insert into catering_requests (company_id, name, email, phone, event_date, start_time, place, guests, details, location_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [f.company_id, v.name, v.email, v.phone, v.eventDate, v.startTime, v.place, v.guests ?? null, v.details, v.locationId]);
  const when = new Date(`${v.eventDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  await notify(base, f.company_id, "requests", {
    title: `Catering request: ${v.name}, ${when}`,
    lines: [`${v.name}${v.guests ? `, ${v.guests} guests` : ""}`, `${when}${v.place ? ` at ${v.place}` : ""}`, ...(v.details ? [v.details.slice(0, 200)] : []), [v.email, v.phone].filter(Boolean).join(" · ")],
    href: "/catering",
  }, deps).catch((e) => console.error(`catering request alert failed: ${(e as Error).message}`));
  return { ok: true };
}

export type RequestRow = { id: string; name: string; email: string | null; phone: string | null; event_date: string; start_time: string | null; place: string | null; guests: number | null; details: string | null; location_id: string | null; location: string | null; status: string; order_id: string | null; created_at: string };
export async function listRequests(db: Queryable, companyId: string, status: "new" | "all" = "new"): Promise<RequestRow[]> {
  return (await db.query<RequestRow>(
    `select r.id, r.name, r.email, r.phone, r.event_date::text, to_char(r.start_time, 'HH24:MI') as start_time, r.place, r.guests, r.details, r.location_id, l.name as location, r.status, r.order_id, r.created_at::text
       from catering_requests r left join locations l on l.id = r.location_id
      where r.company_id = $1 and ($2 = 'all' or r.status = 'new') order by r.status = 'new' desc, r.event_date limit 100`, [companyId, status])).rows;
}
export async function getRequest(db: Queryable, companyId: string, id: string): Promise<RequestRow | null> {
  return (await listRequestsById(db, companyId, id))[0] ?? null;
}
async function listRequestsById(db: Queryable, companyId: string, id: string) {
  return (await db.query<RequestRow>(
    `select r.id, r.name, r.email, r.phone, r.event_date::text, to_char(r.start_time, 'HH24:MI') as start_time, r.place, r.guests, r.details, r.location_id, l.name as location, r.status, r.order_id, r.created_at::text
       from catering_requests r left join locations l on l.id = r.location_id where r.company_id = $1 and r.id = $2`, [companyId, id])).rows;
}
export async function declineRequest(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = await db.query(`update catering_requests set status = 'declined' where id = $1 and company_id = $2 and status = 'new' returning id`, [id, companyId]);
  if (!r.rows.length) throw new UserError("That request was already handled");
}
export async function reopenRequest(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`update catering_requests set status = 'new' where id = $1 and company_id = $2 and status = 'declined'`, [id, companyId]);
}
/** an existing customer with the request's email, to book it under */
export async function customerForRequest(db: Queryable, companyId: string, r: Pick<RequestRow, "email">): Promise<string | null> {
  if (!r.email) return null;
  return (await db.query<{ id: string }>(`select id from contacts where company_id = $1 and kind = 'customer' and is_active and lower($2) = any (select lower(e) from unnest(emails) e) limit 1`, [companyId, r.email])).rows[0]?.id ?? null;
}
