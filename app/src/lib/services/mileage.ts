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

/**
 * Mileage rates, each from a date on (the IRS changes its rate some years mid-year). A trip is worth
 * its miles at the rate in force on its date; the earliest rate also covers any trip before it.
 * from: null is "from the start" (a single rate, or one set before rates had dates).
 */
export type MileageRate = { from: string | null; cents: number };

const okRate = (r: number) => Number.isFinite(r) && r >= 0 && r <= 500;
const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);

/** the company's rates, oldest first, from companies.settings */
export function ratesOf(settings: Record<string, unknown> | null | undefined): MileageRate[] {
  const list = Array.isArray(settings?.mileage_rates) ? (settings.mileage_rates as { from?: unknown; cents?: unknown }[]) : null;
  const rates = (list ?? []).flatMap((r) => (okRate(Number(r?.cents)) && (r.from == null || isDate(r.from)) ? [{ from: (r.from as string | null) ?? null, cents: Number(r.cents) }] : []));
  if (rates.length) return rates.sort((a, b) => (a.from ?? "").localeCompare(b.from ?? ""));
  const legacy = Number(settings?.mileage_rate_cents);
  return [{ from: null, cents: settings?.mileage_rate_cents != null && okRate(legacy) ? legacy : DEFAULT_RATE_CENTS }];
}

/** which of the rates is in force on a date (the earliest also covers anything before it) */
function rateIndexOn(rates: MileageRate[], date: string): number {
  let i = 0;
  rates.forEach((x, j) => { if (x.from == null || x.from <= date) i = j; });
  return i;
}

/** the rate in force on a date */
export function rateOn(rates: MileageRate[], date: string): number {
  return rates[rateIndexOn(rates, date)]?.cents ?? DEFAULT_RATE_CENTS;
}

/** the newest rate (cents a mile, tenths allowed, e.g. 72.5) */
export function rateOf(settings: Record<string, unknown> | null | undefined): number {
  const r = ratesOf(settings);
  return r[r.length - 1].cents;
}

export const centsFor = (miles: number, rateCents: number) => Math.round(miles * rateCents);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** miles grouped by the rate (by its place in the schedule) they're worth, and the total: each group rounded once, like one line per rate */
function valueOf(rates: MileageRate[], trips: { date: string; miles: number }[]): { cents: number; byRate: Map<number, number> } {
  const byRate = new Map<number, number>();
  for (const t of trips) { const i = rateIndexOn(rates, t.date); byRate.set(i, round2((byRate.get(i) ?? 0) + t.miles)); }
  return { cents: [...byRate].reduce((s, [i, m]) => s + centsFor(m, rates[i].cents), 0), byRate: new Map([...byRate].sort((a, b) => a[0] - b[0])) };
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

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

export type MileageSummary = {
  miles: number; trips: number; cents: number;
  /** the newest rate in use in the period (the only one, unless the rate changed during it) */
  rateCents: number;
  /** each rate the period's trips used, oldest first, with its miles and the dates it covered within the period */
  used: { cents: number; miles: number; from: string; to: string }[];
  /** every rate the company has */
  schedule: MileageRate[];
};

/** business miles in a period, and what they're worth, each trip at the rate on its date */
export async function mileageSummary(db: Queryable, companyId: string, from: string, to: string): Promise<MileageSummary> {
  const settings = (await db.query<{ settings: Record<string, unknown> }>(`select settings from companies where id = $1`, [companyId])).rows[0]?.settings;
  const days = (await db.query<{ d: string; miles: string; n: number }>(
    `select to_char((started_at at time zone 'UTC')::date, 'YYYY-MM-DD') as d, sum(distance_miles) as miles, count(*)::int as n
       from trips where company_id = $1 and purpose = 'business' and (started_at at time zone 'UTC')::date between $2::date and $3::date
      group by 1 order by 1`,
    [companyId, from, to],
  )).rows;
  const schedule = ratesOf(settings);
  const { cents, byRate } = valueOf(schedule, days.map((d) => ({ date: d.d, miles: Number(d.miles) })));
  const used = [...byRate].map(([i, miles]) => {
    const start = schedule[i].from && schedule[i].from! > from ? schedule[i].from! : from;
    const next = schedule[i + 1]?.from;
    return { cents: schedule[i].cents, miles, from: start, to: next && dayBefore(next) < to ? dayBefore(next) : to };
  });
  return {
    miles: round2(days.reduce((s, d) => s + Number(d.miles), 0)), trips: days.reduce((s, d) => s + d.n, 0), cents,
    rateCents: used.length ? used[used.length - 1].cents : rateOn(schedule, to), used, schedule,
  };
}

function checkRate(rateCents: number) {
  if (!Number.isFinite(rateCents) || rateCents < 0 || rateCents > 500 || Math.round(rateCents * 10) !== rateCents * 10) {
    throw new UserError("Enter a rate between 0 and 500 cents a mile, with at most one decimal (like 70 or 72.5).", "rate");
  }
}

async function saveRates(db: Queryable, companyId: string, rates: MileageRate[]): Promise<void> {
  const r = await db.query(
    `update companies set settings = (settings - 'mileage_rate_cents') || jsonb_build_object('mileage_rates', $2::jsonb) where id = $1 returning id`,
    [companyId, JSON.stringify(rates)],
  );
  if (!r.rows.length) throw new UserError("Only an admin can change the mileage rate.");
}

/**
 * Admins only (RLS on companies). With a date, the rate applies to trips from that date on and the
 * rates before it stay (a mid-year change); without one, it's the only rate, for every trip.
 */
export async function setMileageRate(db: Queryable, companyId: string, rateCents: number, from: string | null = null): Promise<void> {
  checkRate(rateCents);
  if (from != null && !isDate(from)) throw new UserError("Enter the date the rate starts", "from");
  if (from == null) return saveRates(db, companyId, [{ from: null, cents: rateCents }]);
  const settings = (await db.query<{ settings: Record<string, unknown> }>(`select settings from companies where id = $1`, [companyId])).rows[0]?.settings;
  const rates = ratesOf(settings).filter((r) => r.from !== from);
  await saveRates(db, companyId, [...rates, { from, cents: rateCents }].sort((a, b) => (a.from ?? "").localeCompare(b.from ?? "")));
}

/** take one dated rate away; trips from its date go back to the rate before it */
export async function removeMileageRate(db: Queryable, companyId: string, from: string | null): Promise<void> {
  const settings = (await db.query<{ settings: Record<string, unknown> }>(`select settings from companies where id = $1`, [companyId])).rows[0]?.settings;
  const rates = ratesOf(settings);
  if (rates.length < 2) throw new UserError("That's the only rate. Change it instead.");
  await saveRates(db, companyId, rates.filter((r) => r.from !== from));
}

export const rateText = (c: number) => `${Number.isInteger(c) ? c : c.toFixed(1)}¢ a mile`;
const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Jan 1 to Jun 30, 2026" (the year once when both dates share it) */
export function rangeText(from: string, to: string): string {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${dayText(from)} to ${dayText(to)}`;
  const short = new Date(`${from}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${short} to ${dayText(to)}`;
}

/** "70¢ a mile", or, when the rate changed in the period, "1,200 miles at 70¢ a mile (Jan 1 to Jun 30, 2026) and 800 miles at 72.5¢ a mile (Jul 1 to Dec 31, 2026)" */
export function ratesText(s: Pick<MileageSummary, "rateCents" | "used">): string {
  if (s.used.length < 2) return rateText(s.rateCents);
  return s.used.map((u) => `${milesText(u.miles)} at ${rateText(u.cents)} (${rangeText(u.from, u.to)})`).join(" and ");
}

/** "From the start" or "From Jul 1, 2026" */
export const rateFromText = (r: Pick<MileageRate, "from">, start = "From") => (r.from ? `${start} ${dayText(r.from)}` : `${start} the start`);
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

/** trips by calendar month (YYYY-MM), oldest first, for the monthly report; each trip at the rate on its date */
export function milesByMonth(trips: Trip[], rates: MileageRate[]): MonthMiles[] {
  const m = new Map<string, MonthMiles>();
  for (const t of trips) {
    const k = t.trip_date.slice(0, 7);
    const row = m.get(k) ?? { month: k, trips: 0, business: 0, personal: 0, cents: 0 };
    row.trips++;
    if (t.purpose === "business") row.business = Math.round((row.business + t.distance_miles) * 100) / 100;
    else if (t.purpose === "personal") row.personal = Math.round((row.personal + t.distance_miles) * 100) / 100;
    m.set(k, row);
  }
  const business = trips.filter((t) => t.purpose === "business");
  return [...m.values()].map((r) => ({ ...r, cents: valueOf(rates, business.filter((t) => t.trip_date.startsWith(r.month)).map((t) => ({ date: t.trip_date, miles: t.distance_miles }))).cents }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** the log as a CSV for your accountant: every trip, then a total for each month */
export function mileageCsv(trips: Trip[], rates: MileageRate[], title: string): string {
  const q = (s: string | number | null) => { const v = s == null ? "" : String(s); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const money = (c: number) => (c / 100).toFixed(2);
  const lines = [[title], [], ["Date", "From", "To", "Purpose", "Vehicle", "Miles", "Notes", "Rate (cents a mile)", "Value"]];
  for (const t of [...trips].sort((a, b) => a.trip_date.localeCompare(b.trip_date))) {
    lines.push([t.trip_date, t.start_place ?? "", t.end_place ?? "", t.purpose === "business" ? "Business" : "Personal", t.vehicle ?? "", String(t.distance_miles), t.notes ?? "",
      t.purpose === "business" ? String(rateOn(rates, t.trip_date)) : "", t.purpose === "business" ? money(centsFor(t.distance_miles, rateOn(rates, t.trip_date))) : ""]);
  }
  const many = new Set(trips.filter((t) => t.purpose === "business").map((t) => rateOn(rates, t.trip_date))).size > 1;
  lines.push([], ["Month", "Trips", "Business miles", "Personal miles", many ? "Value, each trip at the rate on its date" : `Value at ${rateText(rateOn(rates, trips[0]?.trip_date ?? "9999-12-31"))}`]);
  const months = milesByMonth(trips, rates);
  for (const r of months) lines.push([r.month, String(r.trips), String(r.business), String(r.personal), money(r.cents)]);
  const tot = months.reduce((s, r) => ({ b: s.b + r.business, p: s.p + r.personal, c: s.c + r.cents, n: s.n + r.trips }), { b: 0, p: 0, c: 0, n: 0 });
  lines.push(["Total", String(tot.n), String(Math.round(tot.b * 100) / 100), String(Math.round(tot.p * 100) / 100), money(tot.c)]);
  return lines.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
