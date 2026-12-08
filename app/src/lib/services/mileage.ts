import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * The mileage log: trips entered by hand (date, where, miles, business or personal). Business miles
 * times the company's rate can show on the profit and loss as a Mileage line (services/pl-layout.ts)
 * and on the tax worksheet's car and truck line. Nothing here posts to the books.
 */

/** cents a mile when none is set: the IRS standard rate for 2025 */
export const DEFAULT_RATE_CENTS = 70;

export type Trip = {
  id: string; trip_date: string; start_place: string | null; end_place: string | null; distance_miles: number;
  purpose: "unreviewed" | "business" | "personal"; vehicle: string | null; notes: string | null;
};

/** the rate in cents a mile (tenths allowed, e.g. 72.5) from companies.settings */
export function rateOf(settings: Record<string, unknown> | null | undefined): number {
  const r = Number(settings?.mileage_rate_cents);
  return Number.isFinite(r) && r >= 0 && r <= 500 ? r : DEFAULT_RATE_CENTS;
}

export const centsFor = (miles: number, rateCents: number) => Math.round(miles * rateCents);

const text = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`).optional().transform((v) => v || null);
export const tripInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date"),
  startPlace: text(200),
  endPlace: text(200),
  miles: z.coerce.number({ message: "Enter the miles" }).positive("Enter the miles").max(10000, "That's more than 10,000 miles for one trip")
    .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Use at most two decimals"),
  purpose: z.enum(["business", "personal"]),
  vehicle: text(100),
  notes: text(1000),
});
export type TripInput = z.input<typeof tripInput>;

export async function listTrips(db: Queryable, companyId: string, from: string, to: string): Promise<Trip[]> {
  const r = await db.query<Trip & { distance_miles: string }>(
    `select id, to_char((started_at at time zone 'UTC')::date, 'YYYY-MM-DD') as trip_date, start_place, end_place,
            distance_miles, purpose, vehicle, notes
       from trips
      where company_id = $1 and (started_at at time zone 'UTC')::date between $2::date and $3::date
      order by started_at desc, created_at desc
      limit 2000`,
    [companyId, from, to],
  );
  return r.rows.map((t) => ({ ...t, distance_miles: Number(t.distance_miles) }));
}

export async function addTrip(db: Queryable, companyId: string, userId: string, input: TripInput): Promise<string> {
  const t = tripInput.parse(input);
  const r = await db.query<{ id: string }>(
    `insert into trips (company_id, user_id, started_at, start_place, end_place, distance_miles, purpose, vehicle, notes)
     values ($1, $2, ($3::date + time '12:00') at time zone 'UTC', $4, $5, $6, $7, $8, $9) returning id`,
    [companyId, userId, t.date, t.startPlace, t.endPlace, t.miles, t.purpose, t.vehicle, t.notes],
  );
  return r.rows[0].id;
}

export async function deleteTrip(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = await db.query(`delete from trips where company_id = $1 and id = $2 returning id`, [companyId, id]);
  if (!r.rows.length) throw new UserError("That trip isn't in the log any more.");
}

export type MileageSummary = { miles: number; trips: number; rateCents: number; cents: number };

/** business miles in a period, and what they're worth at the company's rate */
export async function mileageSummary(db: Queryable, companyId: string, from: string, to: string): Promise<MileageSummary> {
  const r = (await db.query<{ miles: string; trips: number; settings: Record<string, unknown> }>(
    `select coalesce(sum(t.distance_miles), 0) as miles, count(t.id)::int as trips, c.settings
       from companies c
       left join trips t on t.company_id = c.id and t.purpose = 'business'
            and (t.started_at at time zone 'UTC')::date between $2::date and $3::date
      where c.id = $1
      group by c.id`,
    [companyId, from, to],
  )).rows[0];
  const miles = Number(r?.miles ?? 0);
  const rateCents = rateOf(r?.settings);
  return { miles, trips: r?.trips ?? 0, rateCents, cents: centsFor(miles, rateCents) };
}

/** admins only (RLS on companies) */
export async function setMileageRate(db: Queryable, companyId: string, rateCents: number): Promise<void> {
  if (!Number.isFinite(rateCents) || rateCents < 0 || rateCents > 500 || Math.round(rateCents * 10) !== rateCents * 10) {
    throw new UserError("Enter a rate between 0 and 500 cents a mile, with at most one decimal (like 70 or 72.5).", "rate");
  }
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('mileage_rate_cents', $2::numeric) where id = $1 returning id`, [companyId, rateCents]);
  if (!r.rows.length) throw new UserError("Only an admin can change the mileage rate.");
}

export const rateText = (c: number) => `${Number.isInteger(c) ? c : c.toFixed(1)}¢ a mile`;
export const milesText = (m: number) => `${m.toLocaleString("en-US", { maximumFractionDigits: 2 })} mile${m === 1 ? "" : "s"}`;

// ---------------------------------------------------------------------------
// faster entry: the trips you drive most, one tap to log one again
// ---------------------------------------------------------------------------

export type UsualTrip = { start_place: string | null; end_place: string | null; distance_miles: number; purpose: "business" | "personal"; vehicle: string | null; times: number };

/** the routes you log most (same places, miles and purpose), most used first */
export async function usualTrips(db: Queryable, companyId: string, limit = 8): Promise<UsualTrip[]> {
  const r = await db.query<UsualTrip & { distance_miles: string }>(
    `select start_place, end_place, distance_miles, purpose, vehicle, count(*)::int as times
       from (select * from trips where company_id = $1 and purpose in ('business','personal') and (start_place is not null or end_place is not null)
              order by started_at desc limit 2000) t
      group by start_place, end_place, distance_miles, purpose, vehicle
      order by count(*) desc, max(started_at) desc
      limit $2`,
    [companyId, limit],
  );
  return r.rows.map((t) => ({ ...t, distance_miles: Number(t.distance_miles) }));
}

/** the same trip again, on another date */
export async function repeatTrip(db: Queryable, companyId: string, userId: string, id: string, date: string): Promise<string> {
  const t = (await db.query<{ start_place: string | null; end_place: string | null; distance_miles: string; purpose: string; vehicle: string | null; notes: string | null }>(
    `select start_place, end_place, distance_miles, purpose, vehicle, notes from trips where company_id = $1 and id = $2`, [companyId, id],
  )).rows[0];
  if (!t) throw new UserError("That trip isn't in the log any more.");
  return addTrip(db, companyId, userId, {
    date, startPlace: t.start_place ?? undefined, endPlace: t.end_place ?? undefined, miles: Number(t.distance_miles),
    purpose: t.purpose === "personal" ? "personal" : "business", vehicle: t.vehicle ?? undefined, notes: t.notes ?? undefined,
  });
}

export type MonthMiles = { month: string; trips: number; business: number; personal: number; cents: number };

/** trips by calendar month (YYYY-MM), oldest first, for the monthly report */
export function milesByMonth(trips: Trip[], rateCents: number): MonthMiles[] {
  const m = new Map<string, MonthMiles>();
  for (const t of trips) {
    const k = t.trip_date.slice(0, 7);
    const row = m.get(k) ?? { month: k, trips: 0, business: 0, personal: 0, cents: 0 };
    row.trips++;
    if (t.purpose === "business") row.business = Math.round((row.business + t.distance_miles) * 100) / 100;
    else if (t.purpose === "personal") row.personal = Math.round((row.personal + t.distance_miles) * 100) / 100;
    m.set(k, row);
  }
  return [...m.values()].map((r) => ({ ...r, cents: centsFor(r.business, rateCents) })).sort((a, b) => a.month.localeCompare(b.month));
}

/** the log as a CSV for your accountant: every trip, then a total for each month */
export function mileageCsv(trips: Trip[], rateCents: number, title: string): string {
  const q = (s: string | number | null) => { const v = s == null ? "" : String(s); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const money = (c: number) => (c / 100).toFixed(2);
  const lines = [[title], [], ["Date", "From", "To", "Purpose", "Vehicle", "Miles", "Notes", "Value"]];
  for (const t of [...trips].sort((a, b) => a.trip_date.localeCompare(b.trip_date))) {
    lines.push([t.trip_date, t.start_place ?? "", t.end_place ?? "", t.purpose === "business" ? "Business" : "Personal", t.vehicle ?? "", String(t.distance_miles), t.notes ?? "",
      t.purpose === "business" ? money(centsFor(t.distance_miles, rateCents)) : ""]);
  }
  lines.push([], ["Month", "Trips", "Business miles", "Personal miles", `Value at ${rateText(rateCents)}`]);
  const months = milesByMonth(trips, rateCents);
  for (const r of months) lines.push([r.month, String(r.trips), String(r.business), String(r.personal), money(r.cents)]);
  const tot = months.reduce((s, r) => ({ b: s.b + r.business, p: s.p + r.personal, c: s.c + r.cents, n: s.n + r.trips }), { b: 0, p: 0, c: 0, n: 0 });
  lines.push(["Total", String(tot.n), String(Math.round(tot.b * 100) / 100), String(Math.round(tot.p * 100) / 100), money(tot.c)]);
  return lines.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
