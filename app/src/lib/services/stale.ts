import type { Queryable } from "@/lib/db/core";
import { UserError } from "./lists";

export const STALE_MESSAGE = "This changed since you opened it, in another tab or by someone else. Nothing was saved. Reload to see the latest, then make your change again.";

/**
 * an edit form says which version of the transaction it was opened on; saving over a newer one
 * would quietly undo someone's change, so it's refused. Locks the row for the rest of the save.
 * No version (an older form, a script): no check.
 */
export async function assertVersion(tx: Queryable, companyId: string, id: string, version: number | null | undefined) {
  if (version == null) return;
  const r = await tx.query<{ version: string }>(`select version from transactions where id = $1 and company_id = $2 for update`, [id, companyId]);
  // a missing row is the service's own "no longer exists"
  if (r.rows[0] && Number(r.rows[0].version) !== version) throw new UserError(STALE_MESSAGE);
}
