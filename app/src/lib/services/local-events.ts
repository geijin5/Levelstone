import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Local events: fairs, parades, school's out, a big game. Kept next to sales, so a busy (or quiet)
 * day has its reason, and next year's plan starts from this year's. A past event shows its sales
 * against a usual day: the same weekdays over the eight weeks before it.
 */

import { EVENT_KINDS } from "@/lib/event-kinds";
export { EVENT_KINDS };
export type LocalEvent = { id: string; name: string; start_date: string; end_date: string; location_id: string | null; location: string | null; kind: keyof typeof EVENT_KINDS; notes: string | null; yearly: boolean };

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day");
export const eventInput = z.object({
  name: z.string().trim().min(1, "Name it, like Anaconda Days").max(120),
  startDate: iso,
  endDate: z.preprocess((v) => (v === "" ? undefined : v), iso.optional()),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable()).default(null),
  kind: z.enum(Object.keys(EVENT_KINDS) as [keyof typeof EVENT_KINDS, ...(keyof typeof EVENT_KINDS)[]]).default("event"),
  notes: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
  yearly: z.boolean().default(false),
}).transform((v) => ({ ...v, endDate: v.endDate ?? v.startDate }))
  .refine((v) => v.endDate >= v.startDate, { message: "End on or after the first day", path: ["endDate"] })
  .refine((v) => (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86400000 <= 60, { message: "Keep it to 60 days or fewer", path: ["endDate"] });

const COLS = `e.id, e.name, e.start_date::text, e.end_date::text, e.location_id, l.name as location, e.kind, e.notes, e.yearly`;

export async function listEvents(db: Queryable, companyId: string, a: { from: string; to: string }): Promise<LocalEvent[]> {
  return (await db.query<LocalEvent>(
    `select ${COLS} from local_events e left join locations l on l.id = e.location_id
      where e.company_id = $1 and e.end_date >= $2 and e.start_date <= $3 order by e.start_date, lower(e.name)`, [companyId, a.from, a.to])).rows;
}

export async function saveEvent(db: Queryable, companyId: string, id: string | null, raw: z.input<typeof eventInput>): Promise<string> {
  const v = eventInput.parse(raw);
  if (v.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
  const args = [companyId, v.name, v.startDate, v.endDate, v.locationId, v.kind, v.notes, v.yearly];
  if (!id) {
    if ((await db.query<{ n: number }>(`select count(*)::int as n from local_events where company_id = $1`, [companyId])).rows[0].n >= 2000) throw new UserError("That’s a lot of events: remove some old ones first");
    return (await db.query<{ id: string }>(`insert into local_events (company_id, name, start_date, end_date, location_id, kind, notes, yearly) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, args)).rows[0].id;
  }
  const r = await db.query(`update local_events set name = $2, start_date = $3, end_date = $4, location_id = $5, kind = $6, notes = $7, yearly = $8 where company_id = $1 and id = $9 returning id`, [...args, id]);
  if (!r.rows.length) throw new UserError("That event is gone");
  return id;
}
export async function removeEvent(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from local_events where id = $1 and company_id = $2`, [id, companyId]);
}

const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** the same weekday, about a year on: dates move to keep "the second Saturday in August" a Saturday */
export function nextYear(d: string): string {
  const plus = addDays(d, 364);
  return Number(plus.slice(0, 4)) === Number(d.slice(0, 4)) + 1 ? plus : addDays(d, 371);
}

/** a copy for next year, on the same weekdays; returns its id (or the one already there) */
export async function copyToNextYear(db: Queryable, companyId: string, id: string): Promise<string> {
  const e = (await db.query<LocalEvent>(`select ${COLS} from local_events e left join locations l on l.id = e.location_id where e.id = $1 and e.company_id = $2`, [id, companyId])).rows[0];
  if (!e) throw new UserError("That event is gone");
  const start = nextYear(e.start_date), end = addDays(start, (Date.parse(e.end_date) - Date.parse(e.start_date)) / 86400000);
  const there = (await db.query<{ id: string }>(`select id from local_events where company_id = $1 and lower(name) = lower($2) and start_date between $3::date - 14 and $3::date + 14`, [companyId, e.name, start])).rows[0];
  if (there) return there.id;
  return saveEvent(db, companyId, null, { name: e.name, startDate: start, endDate: end, locationId: e.location_id, kind: e.kind, notes: e.notes, yearly: e.yearly });
}

export type EventSales = { sales_cents: number; usual_cents: number; vs_usual: number | null; open_days: number };

/**
 * Each past event's sales (income in the books, at its shop or every shop) on its days, against a
 * usual day: the average for each of those weekdays over the eight weeks before it, days with sales only.
 */
export async function eventSales(db: Queryable, companyId: string, events: LocalEvent[], today: string): Promise<Map<string, EventSales>> {
  const out = new Map<string, EventSales>();
  for (const e of events.filter((x) => x.start_date < today)) {
    const end = e.end_date < today ? e.end_date : addDays(today, -1);
    const days = (await db.query<{ day: string; cents: string }>(
      `select e.txn_date::text as day, sum(e.credit_cents - e.debit_cents)::text as cents
         from ledger_entries e join accounts a on a.id = e.account_id and a.account_type = 'income' join transactions t on t.id = e.transaction_id
        where e.company_id = $1 and e.txn_date between $2::date - 56 and $3 and ($4::uuid is null or t.location_id = $4)
        group by 1`, [companyId, e.start_date, end, e.location_id])).rows.map((r) => ({ day: r.day, cents: Number(r.cents) }));
    const dow = (s: string) => new Date(`${s}T12:00:00Z`).getUTCDay();
    const before = days.filter((d) => d.day < e.start_date && d.cents > 0);
    const usualFor = (s: string) => { const l = before.filter((d) => dow(d.day) === dow(s)); return l.length ? l.reduce((t, d) => t + d.cents, 0) / l.length : 0; };
    const during = days.filter((d) => d.day >= e.start_date && d.day <= end);
    const sales = during.reduce((t, d) => t + d.cents, 0);
    let usual = 0;
    for (let d = e.start_date; d <= end; d = addDays(d, 1)) usual += usualFor(d);
    out.set(e.id, { sales_cents: sales, usual_cents: Math.round(usual), vs_usual: usual > 0 && before.length >= 4 ? Math.round((sales / usual - 1) * 100) / 100 : null, open_days: during.filter((d) => d.cents > 0).length });
  }
  return out;
}

/** events in the next week, for Home (staff included) */
export async function comingUp(db: Queryable, companyId: string, today: string, days = 7): Promise<LocalEvent[]> {
  return listEvents(db, companyId, { from: today, to: addDays(today, days) });
}
