import type { Db, Queryable } from "@/lib/db/core";
import { STARTER_ACCOUNTS } from "./company";
import { UserError } from "./lists";

/**
 * Home's "Get your books ready" list for new books. Every step is read from the books themselves,
 * so it ticks itself off however the work was done; only "hidden" is stored (companies.settings).
 */
export type StartKey = "accounts" | "lines" | "review" | "sale";
export type GetStarted = { steps: { key: StartKey; done: boolean }[]; done: number; total: number; hidden: boolean };

const STARTER_BANKS = STARTER_ACCOUNTS.filter((a) => a.type === "bank" || a.type === "credit_card").map((a) => a.name);

/** what's left (and whether an admin hid the list), or null once every step is done */
export async function getStarted(db: Queryable, companyId: string): Promise<GetStarted | null> {
  const r = (await db.query<{ hidden: boolean; accounts: boolean; lines: boolean; review: boolean; sale: boolean }>(
    `select coalesce((c.settings->>'get_started_hidden')::boolean, false) as hidden,
            -- a bank or card account of their own: added or renamed, or a starter one with something in it
            exists (select 1 from accounts a where a.company_id = c.id and a.is_active and a.account_type in ('bank','credit_card')
                      and (a.name <> all($2::text[])
                           or exists (select 1 from ledger_entries l where l.account_id = a.id)
                           or exists (select 1 from bank_accounts b join bank_feed_txns f on f.bank_account_id = b.id where b.account_id = a.id))) as accounts,
            exists (select 1 from bank_feed_txns f where f.company_id = c.id) as lines,
            exists (select 1 from bank_feed_txns f where f.company_id = c.id and f.status in ('categorized','excluded')) as review,
            -- a business that sells through Square has its sales without ever sending an invoice
            (exists (select 1 from transactions t where t.company_id = c.id and t.txn_type in ('invoice','sales_receipt') and t.status <> 'draft' and t.voided_at is null)
              or exists (select 1 from bank_feed_txns f where f.company_id = c.id and f.external_id like 'square:pay:%')) as sale
       from companies c where c.id = $1`,
    [companyId, STARTER_BANKS],
  )).rows[0];
  if (!r) return null;
  const steps = (["accounts", "lines", "review", "sale"] as const).map((key) => ({ key, done: r[key] }));
  const done = steps.filter((s) => s.done).length;
  return done === steps.length ? null : { steps, done, total: steps.length, hidden: r.hidden };
}

/** off Home, or back on it. Admins only (RLS on companies) */
export async function setGetStartedHidden(db: Pick<Db, "query">, companyId: string, hidden: boolean): Promise<void> {
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('get_started_hidden', $2::boolean) where id = $1 returning id`, [companyId, hidden]);
  if (!r.rows.length) throw new UserError("Only an admin can hide this list or bring it back.");
}
