import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * Locations (your shops or branches) for a profit and loss per location. A transaction belongs to
 * at most one. It's filled in for you from the bank or card account the money went through, or from
 * the Square location of a sale, and can be changed on the transaction's page.
 */
export const locationInput = z.object({ name: z.string().trim().min(1, "Enter a name").max(100, "Keep the name under 100 characters") });

export type LocationRow = { id: string; name: string; is_active: boolean; txns: number; accounts: string[] };

export async function listLocations(db: Queryable, companyId: string, opts: { includeInactive?: boolean } = {}): Promise<LocationRow[]> {
  const r = await db.query<LocationRow>(
    `select l.id, l.name, l.is_active,
            (select count(*)::int from transactions t where t.location_id = l.id and t.voided_at is null) as txns,
            coalesce((select array_agg(a.name order by lower(a.name)) from accounts a where a.location_id = l.id), '{}') as accounts
       from locations l
      where l.company_id = $1 and ($2 or l.is_active)
      order by l.is_active desc, lower(l.name)`,
    [companyId, !!opts.includeInactive],
  );
  return r.rows;
}

const dupe = (e: unknown) => (e as { code?: string }).code === "23505";

export async function saveLocation(db: Queryable, companyId: string, id: string | null, raw: z.input<typeof locationInput>): Promise<string> {
  const { name } = locationInput.parse(raw);
  try {
    if (id) {
      const r = await db.query<{ id: string }>(`update locations set name = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, name]);
      if (!r.rows[0]) throw new UserError("That location no longer exists");
      return id;
    }
    return (await db.query<{ id: string }>(`insert into locations (company_id, name) values ($1, $2) returning id`, [companyId, name])).rows[0].id;
  } catch (e) {
    if (dupe(e)) throw new UserError("There's already a location with that name", "name");
    throw e;
  }
}

/** an inactive location keeps its transactions but isn't offered for new ones */
export async function setLocationActive(db: Queryable, companyId: string, id: string, active: boolean) {
  const r = await db.query(`update locations set is_active = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, active]);
  if (!r.rows.length) throw new UserError("That location no longer exists");
  if (!active) await db.query(`update accounts set location_id = null where location_id = $1 and company_id = $2`, [id, companyId]);
}

async function checkLocation(db: Queryable, companyId: string, id: string | null) {
  if (id && !(await db.query(`select 1 from locations where id = $1 and company_id = $2`, [id, companyId])).rows.length) throw new UserError("Choose a location");
}

/** the bank and card accounts, with the location money through each belongs to */
export async function accountLocations(db: Queryable, companyId: string) {
  return (await db.query<{ id: string; name: string; account_type: string; location_id: string | null; untagged: number }>(
    `select a.id, a.name, a.account_type, a.location_id,
            (select count(*)::int from transactions t where t.account_id = a.id and t.location_id is null and t.voided_at is null
                and t.txn_type not in ('transfer','journal_entry','estimate','purchase_order')) as untagged
       from accounts a where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card')
      order by a.account_type, lower(a.name)`,
    [companyId],
  )).rows;
}

/** money in and out of this bank or card account belongs to this location from now on (null: none) */
export async function setAccountLocation(db: Queryable, companyId: string, accountId: string, locationId: string | null) {
  await checkLocation(db, companyId, locationId);
  const r = await db.query(`update accounts set location_id = $3 where id = $1 and company_id = $2 and account_type in ('bank','credit_card') returning id`, [accountId, companyId, locationId]);
  if (!r.rows.length) throw new UserError("Choose a bank or card account");
}

/**
 * Tags what's already in the books through this account with its location: transactions with no
 * location only, so nothing set by hand changes. Transfers and journal entries are left alone.
 * Returns how many were tagged.
 */
export async function tagAccountHistory(db: Queryable, companyId: string, accountId: string): Promise<number> {
  const a = (await db.query<{ location_id: string | null }>(`select location_id from accounts where id = $1 and company_id = $2`, [accountId, companyId])).rows[0];
  if (!a) throw new UserError("That account no longer exists");
  if (!a.location_id) throw new UserError("Choose a location for this account first");
  const r = await db.query(
    `update transactions set location_id = $3 where company_id = $2 and account_id = $1 and location_id is null and voided_at is null
        and txn_type not in ('transfer','journal_entry','estimate','purchase_order') returning id`,
    [accountId, companyId, a.location_id],
  );
  return r.rows.length;
}

/** sets one transaction's location (null takes it off). Voided ones can't change. */
export async function setTransactionLocation(db: Queryable, companyId: string, txnId: string, locationId: string | null) {
  await checkLocation(db, companyId, locationId);
  const r = await db.query(`update transactions set location_id = $3 where id = $1 and company_id = $2 and voided_at is null returning id`, [txnId, companyId, locationId]);
  if (!r.rows.length) throw new UserError("That transaction can't be changed");
}

/** for the picker on a transaction: its location, and active locations (plus its own) */
export async function locationChoices(db: Queryable, companyId: string, txnId: string): Promise<{ current: string | null; locations: { id: string; name: string }[] }> {
  const current = (await db.query<{ location_id: string | null }>(`select location_id from transactions where id = $1 and company_id = $2`, [txnId, companyId])).rows[0]?.location_id ?? null;
  const locations = (await db.query<{ id: string; name: string }>(
    `select id, name from locations where company_id = $1 and (is_active or id = $2) order by lower(name)`, [companyId, current],
  )).rows;
  return { current, locations };
}

// ---------------------------------------------------------------------------
// Square locations → yours
// ---------------------------------------------------------------------------

export type SquareLocationMap = { connectionId: string; name: string; map: Record<string, string | null>; seen: { id: string; name: string; lines: number }[]; unplaced: number };

/** each Square connection, the Square locations its lines came from, and where they're mapped */
export async function squareLocationMaps(db: Queryable, companyId: string): Promise<SquareLocationMap[]> {
  const conns = (await db.query<{ id: string; institution_name: string; location_map: Record<string, string | null>; location_names: Record<string, string> }>(
    `select id, institution_name, location_map, location_names from bank_connections where company_id = $1 and provider = 'square' order by created_at`, [companyId],
  )).rows;
  const out: SquareLocationMap[] = [];
  for (const c of conns) {
    const counts = (await db.query<{ id: string | null; lines: number }>(
      `select f.source_location as id, count(*)::int as lines from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
        where b.connection_id = $1 group by f.source_location`, [c.id],
    )).rows;
    const names = c.location_names ?? {};
    const ids = new Set([...Object.keys(names), ...counts.filter((x) => x.id).map((x) => x.id!)]);
    const seen = [...ids].map((id) => ({ id, name: names[id] ?? id, lines: counts.find((x) => x.id === id)?.lines ?? 0 })).sort((a, b) => a.name.localeCompare(b.name));
    out.push({ connectionId: c.id, name: c.institution_name, map: c.location_map ?? {}, seen, unplaced: counts.find((x) => x.id == null)?.lines ?? 0 });
  }
  return out;
}

/**
 * Maps one Square location to one of yours, and applies it to every line from there: the lines get
 * the location, and transactions already made from them get it too, unless set by hand.
 */
export async function mapSquareLocation(db: Queryable, companyId: string, connectionId: string, squareLocationId: string, locationId: string | null): Promise<number> {
  await checkLocation(db, companyId, locationId);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(squareLocationId)) throw new UserError("That Square location isn't known here");
  const r = await db.query(
    `update bank_connections set location_map = location_map || jsonb_build_object($3::text, $4::text) where id = $1 and company_id = $2 and provider = 'square' returning id`,
    [connectionId, companyId, squareLocationId, locationId],
  );
  if (!r.rows.length) throw new UserError("That Square connection no longer exists");
  const lines = await db.query<{ id: string }>(
    `update bank_feed_txns f set location_id = $3 from bank_accounts b
      where b.id = f.bank_account_id and b.connection_id = $1 and f.company_id = $2 and f.source_location = $4 returning f.id`,
    [connectionId, companyId, locationId, squareLocationId],
  );
  // the update trigger hands the location to each line's transaction when it has none
  return lines.rows.length;
}

/** the location a Square line should get as it comes in */
export function squareLineLocation(map: Record<string, string | null> | null | undefined, squareLocationId: string): string | null {
  return (map ?? {})[squareLocationId] ?? null;
}

/**
 * Reads the Square connection's whole history again, from its start date, so lines brought in
 * before locations existed learn which Square location they came from. Lines already there keep
 * everything else; nothing is added twice.
 */
export async function rereadSquareHistory(db: Queryable, companyId: string, connectionId: string) {
  const r = await db.query(`update bank_connections set sync_cursor = null where id = $1 and company_id = $2 and provider = 'square' returning id`, [connectionId, companyId]);
  if (!r.rows.length) throw new UserError("That Square connection no longer exists");
}
