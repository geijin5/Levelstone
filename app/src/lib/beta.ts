import type { Queryable } from "@/lib/db/core";
import { IN_BETA } from "@/lib/brand";

/**
 * How many businesses (companies) the free beta takes. BETA_MAX_COMPANIES:
 *   unset   30 while IN_BETA, otherwise no cap
 *   "none"  no cap
 *   "0"     closed: nobody new
 *   "45"    that many
 * A value that isn't a whole number falls back to the default rather than opening the doors.
 * The database enforces it (create_company in 0007_beta_cap.sql); this only reads the setting.
 */
export const BETA_DEFAULT = 30;

export function betaCap(): number | null {
  const raw = process.env.BETA_MAX_COMPANIES?.trim();
  if (raw === "none") return null;
  if (raw) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0) return n;
    console.warn(`BETA_MAX_COMPANIES=${JSON.stringify(raw)} isn't a whole number or "none"; using ${BETA_DEFAULT}`);
    return BETA_DEFAULT;
  }
  return IN_BETA ? BETA_DEFAULT : null;
}

/** places taken and whether the beta is full. Needs the base database: it counts every company. */
export async function betaPlaces(base: Queryable): Promise<{ cap: number | null; taken: number; full: boolean }> {
  const cap = betaCap();
  const taken = Number((await base.query<{ n: number }>(`select count(*)::int n from companies`)).rows[0].n);
  return { cap, taken, full: cap !== null && taken >= cap };
}

export const BETA_FULL_MESSAGE = "The beta is full right now, so new books can’t be set up yet. Your account is kept, and you’ll be able to set up as soon as a place opens.";
