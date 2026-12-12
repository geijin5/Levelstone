import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

/**
 * The connections that feed Banking by themselves (S06). Square is the only one: connecting,
 * syncing and disconnecting are in square-feed.ts. Every other account takes statement uploads.
 */

const uuid = z.string().uuid();

export type ConnectionRow = {
  id: string; institution_name: string; status: "ok" | "needs_reauth" | "error" | "disconnected"; error_code: string | null;
  last_synced_at: string | null; created_at: string;
  accounts: { account_id: string; name: string; mask: string | null }[];
};

/** connections with their accounts. Any member can read; works with userDb (RLS) */
export async function listConnections(db: Queryable, companyId: string): Promise<ConnectionRow[]> {
  const r = await db.query<Omit<ConnectionRow, "accounts">>(
    `select id, institution_name, status, error_code, last_synced_at::text, created_at::text from bank_connections where company_id = $1 order by institution_name, created_at`,
    [companyId],
  );
  if (!r.rows.length) return [];
  const accts = await db.query<{ connection_id: string; account_id: string; name: string; mask: string | null }>(
    `select b.connection_id, b.account_id, a.name, b.mask from bank_accounts b join accounts a on a.id = b.account_id
      where b.company_id = $1 and b.connection_id is not null order by a.name`,
    [companyId],
  );
  return r.rows.map((c) => ({ ...c, accounts: accts.rows.filter((a) => a.connection_id === c.id).map(({ connection_id: _c, ...a }) => (void _c, a)) }));
}

/** a connection of this company, or a clear error (checked through the person's own db handle) */
export async function assertConnection(db: Queryable, companyId: string, connectionId: string) {
  const r = await db.query(`select 1 from bank_connections where id = $1 and company_id = $2`, [uuid.parse(connectionId), companyId]);
  if (!r.rows.length) throw new UserError("That connection wasn’t found.");
}

/** connections the daily job should sync: working ones not synced in the last 12 hours */
export async function staleConnections(base: Queryable): Promise<string[]> {
  const r = await base.query<{ id: string }>(
    `select id from bank_connections where status = 'ok' and (last_synced_at is null or last_synced_at < now() - interval '12 hours') order by last_synced_at nulls first limit 200`,
  );
  return r.rows.map((x) => x.id);
}
