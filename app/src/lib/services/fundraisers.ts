import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Fundraiser nights: "20% of tonight's sales go to the Lincoln PTA". Levelstone adds up the Square
 * sales it has read for that shop (or every shop) between the start and end time, in the business's
 * time zone, and works out what to give. Sales are before tax and tips, with refunds taken off.
 */

export type Fundraiser = {
  id: string; name: string; location_id: string | null; location: string | null; event_date: string; start_time: string; end_time: string;
  percent: number; contact: string | null; notes: string | null; paid_on: string | null; paid_note: string | null;
};
export type FundraiserTotals = { sales_cents: number; orders: number; give_cents: number; read_through: string | null };

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, "Choose a time");
export const fundraiserInput = z.object({
  name: z.string().trim().min(1, "Say who it’s for, like Lincoln Elementary PTA").max(120),
  locationId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable()).default(null),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day"),
  startTime: time, endTime: time,
  percent: z.coerce.number({ message: "Enter the share, like 20" }).gt(0, "Enter the share, like 20").max(100, "That’s more than all of it"),
  contact: z.string().trim().max(200).optional().nullable().transform((v) => v || null),
  notes: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
}).refine((v) => v.endTime.slice(0, 5) > v.startTime.slice(0, 5), { message: "End after it starts", path: ["endTime"] });

const COLS = `f.id, f.name, f.location_id, l.name as location, f.event_date::text, to_char(f.start_time, 'HH24:MI') as start_time, to_char(f.end_time, 'HH24:MI') as end_time,
              f.percent::float8 as percent, f.contact, f.notes, f.paid_on::text, f.paid_note`;

export async function listFundraisers(db: Queryable, companyId: string): Promise<Fundraiser[]> {
  return (await db.query<Fundraiser>(`select ${COLS} from fundraisers f left join locations l on l.id = f.location_id where f.company_id = $1 order by f.event_date desc, f.start_time desc limit 200`, [companyId])).rows;
}
export async function getFundraiser(db: Queryable, companyId: string, id: string): Promise<Fundraiser | null> {
  return (await db.query<Fundraiser>(`select ${COLS} from fundraisers f left join locations l on l.id = f.location_id where f.company_id = $1 and f.id = $2`, [companyId, id])).rows[0] ?? null;
}

export async function saveFundraiser(db: Queryable, companyId: string, id: string | null, raw: z.input<typeof fundraiserInput>): Promise<string> {
  const v = fundraiserInput.parse(raw);
  if (v.locationId && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [v.locationId, companyId])).rows.length) throw new UserError("Choose a shop", "locationId");
  const args = [companyId, v.name, v.locationId, v.eventDate, v.startTime, v.endTime, v.percent, v.contact, v.notes];
  if (!id) return (await db.query<{ id: string }>(
    `insert into fundraisers (company_id, name, location_id, event_date, start_time, end_time, percent, contact, notes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, args)).rows[0].id;
  const r = await db.query(`update fundraisers set name = $2, location_id = $3, event_date = $4, start_time = $5, end_time = $6, percent = $7, contact = $8, notes = $9 where company_id = $1 and id = $10 returning id`, [...args, id]);
  if (!r.rows.length) throw new UserError("That fundraiser is gone");
  return id;
}
export async function removeFundraiser(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`delete from fundraisers where id = $1 and company_id = $2`, [id, companyId]);
}
export async function setPaid(db: Queryable, companyId: string, id: string, paid: { on: string; note?: string | null } | null): Promise<void> {
  if (paid && !/^\d{4}-\d{2}-\d{2}$/.test(paid.on)) throw new UserError("Choose the day you paid", "paidOn");
  const r = await db.query(`update fundraisers set paid_on = $3, paid_note = $4 where id = $1 and company_id = $2 returning id`, [id, companyId, paid?.on ?? null, paid?.note?.trim().slice(0, 200) || null]);
  if (!r.rows.length) throw new UserError("That fundraiser is gone");
}

/** the evening's Square sales and the share to give, for each fundraiser asked about */
export async function fundraiserTotals(db: Queryable, companyId: string, ids: string[]): Promise<Map<string, FundraiserTotals>> {
  const r = (await db.query<{ id: string; sales: string; orders: number; percent: number; read_through: string | null }>(
    `select f.id, coalesce(sum(s.gross_cents), 0)::text as sales, count(distinct s.order_id)::int as orders, f.percent::float8 as percent,
            (select max(c.orders_synced_at)::text from bank_connections c where c.company_id = f.company_id and c.provider = 'square' and c.status <> 'disconnected') as read_through
       from fundraisers f join companies co on co.id = f.company_id
       left join square_sales s on s.company_id = f.company_id and (f.location_id is null or s.location_id = f.location_id)
             and s.closed_at >= (f.event_date + f.start_time) at time zone co.timezone and s.closed_at < (f.event_date + f.end_time) at time zone co.timezone
      where f.company_id = $1 and f.id = any($2::uuid[]) group by f.id`, [companyId, ids])).rows;
  return new Map(r.map((x) => {
    const sales = Number(x.sales);
    return [x.id, { sales_cents: sales, orders: x.orders, give_cents: Math.round((sales * x.percent) / 100), read_through: x.read_through }];
  }));
}

/** today's or tonight's fundraisers, for the counter */
export async function fundraisersOn(db: Queryable, companyId: string, date: string): Promise<Fundraiser[]> {
  return (await db.query<Fundraiser>(`select ${COLS} from fundraisers f left join locations l on l.id = f.location_id where f.company_id = $1 and f.event_date = $2 order by f.start_time`, [companyId, date])).rows;
}

// ── the flyer: a public page the group can share or print ─────────────────────────────────────

/** makes (or keeps) the flyer's link, and its line for supporters */
export async function shareFundraiser(db: Queryable, companyId: string, id: string, note?: string | null): Promise<string> {
  const v = note === undefined ? undefined : (note ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null;
  const r = (await db.query<{ share_token: string }>(
    `update fundraisers set share_token = coalesce(share_token, $3)${v === undefined ? "" : ", flyer_note = $4"} where id = $1 and company_id = $2 returning share_token`,
    v === undefined ? [id, companyId, randomBytes(18).toString("base64url")] : [id, companyId, randomBytes(18).toString("base64url"), v])).rows[0];
  if (!r) throw new UserError("That fundraiser is gone");
  return r.share_token;
}
export async function stopSharing(db: Queryable, companyId: string, id: string): Promise<void> {
  await db.query(`update fundraisers set share_token = null where id = $1 and company_id = $2`, [id, companyId]);
}
export async function flyerState(db: Queryable, companyId: string, id: string): Promise<{ token: string | null; note: string | null }> {
  const r = (await db.query<{ share_token: string | null; flyer_note: string | null }>(`select share_token, flyer_note from fundraisers where id = $1 and company_id = $2`, [id, companyId])).rows[0];
  return { token: r?.share_token ?? null, note: r?.flyer_note ?? null };
}

export type Flyer = { name: string; business: string; shop: string | null; address: string | null; event_date: string; start_time: string; end_time: string; percent: number; note: string | null; past: boolean };
/** what the flyer shows, by its link; null when the link is wrong or was stopped. Server only */
export async function publicFlyer(base: BaseDb, tok: string): Promise<Flyer | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tok)) return null;
  const f = (await base.query<Flyer & { company_address: Record<string, string> | null; place: string | null }>(
    `select f.name, c.name as business, l.name as shop, f.event_date::text, to_char(f.start_time, 'HH24:MI') as start_time, to_char(f.end_time, 'HH24:MI') as end_time,
            f.percent::float8 as percent, f.flyer_note as note, f.event_date < (now() at time zone c.timezone)::date as past, c.address as company_address,
            (select p.label from weather_places p where p.company_id = f.company_id and p.location_id = f.location_id limit 1) as place
       from fundraisers f join companies c on c.id = f.company_id left join locations l on l.id = f.location_id
      where f.share_token = $1`, [tok])).rows[0];
  if (!f) return null;
  const a = f.company_address;
  const companyAddress = a ? [a.line1, a.line2, [a.city, [a.region, a.postal].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ") : "";
  // a shop's own address (from where its weather is) when it has one; the business's otherwise
  const address = f.place || companyAddress || null;
  return { name: f.name, business: f.business, shop: f.shop, address, event_date: f.event_date, start_time: f.start_time, end_time: f.end_time, percent: f.percent, note: f.note, past: f.past };
}
