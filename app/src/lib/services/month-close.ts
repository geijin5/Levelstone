import "server-only";
import type { Queryable } from "@/lib/db/core";

/**
 * Closing the month: the checks an accountant runs before locking a period, each one with a
 * count and a link to fix it. When the required ones pass, an admin locks the books through the
 * month's last day (the same closing date as Settings, Advanced).
 */
export type CloseCheck = {
  key: "reconciled" | "bank_review" | "uncategorized" | "undeposited" | "drafts" | "overdue";
  label: string; ok: boolean; required: boolean; detail: string; href: string | null; count: number; cents?: number;
};
export type MonthClose = { month: string; start: string; end: string; closedThrough: string | null; closed: boolean; ready: boolean; checks: CloseCheck[] };

export const monthBounds = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};
const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function monthClose(db: Queryable, companyId: string, month: string): Promise<MonthClose> {
  const { start, end } = monthBounds(month);
  const [accts, feed, uncat, undep, drafts, overdue, co] = await Promise.all([
    db.query<{ id: string; name: string; last_end: string | null }>(
      `select a.id, a.name, (select max(r.statement_end_date)::text from reconciliations r where r.account_id = a.id and r.status = 'completed') as last_end
         from accounts a
        where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card')
          and exists (select 1 from ledger_entries e where e.account_id = a.id and e.txn_date <= $2)
        order by a.name`, [companyId, end]),
    db.query<{ n: number }>(`select count(*)::int as n from bank_feed_txns where company_id = $1 and status = 'for_review' and posted_date <= $2`, [companyId, end]),
    db.query<{ n: number; c: string }>(
      `select count(distinct e.transaction_id)::int as n, coalesce(sum(abs(e.debit_cents - e.credit_cents)), 0)::text as c
         from ledger_entries e join accounts a on a.id = e.account_id
        where a.company_id = $1 and a.system_role in ('uncategorized_income','uncategorized_expense','uncategorized_asset') and e.txn_date between $2 and $3`, [companyId, start, end]),
    db.query<{ c: string }>(
      `select coalesce(sum(e.debit_cents - e.credit_cents), 0)::text as c from ledger_entries e join accounts a on a.id = e.account_id
        where a.company_id = $1 and a.system_role = 'undeposited_funds' and e.txn_date <= $2`, [companyId, end]),
    db.query<{ n: number }>(`select count(*)::int as n from transactions where company_id = $1 and status = 'draft' and voided_at is null and txn_date between $2 and $3`, [companyId, start, end]),
    db.query<{ n: number; c: string }>(
      `select count(*)::int as n, coalesce(sum(balance_cents), 0)::text as c from transactions
        where company_id = $1 and txn_type = 'invoice' and voided_at is null and status <> 'draft' and balance_cents > 0 and due_date < $2`, [companyId, end]),
    db.query<{ closing_date: string | null }>(`select closing_date::text as closing_date from companies where id = $1`, [companyId]),
  ]);
  const behind = accts.rows.filter((a) => !a.last_end || a.last_end < end);
  const und = Number(undep.rows[0].c), unc = uncat.rows[0], od = overdue.rows[0];
  const checks: CloseCheck[] = [
    {
      key: "reconciled", label: "Reconcile every bank and card account", required: true, ok: behind.length === 0, count: behind.length, href: "/reconcile",
      detail: behind.length ? `Not reconciled through ${end}: ${behind.map((a) => a.name).join(", ")}.` : accts.rows.length ? "Every account is reconciled through the month’s end." : "No bank or card accounts to reconcile.",
    },
    {
      key: "bank_review", label: "Review downloaded bank lines", required: true, ok: feed.rows[0].n === 0, count: feed.rows[0].n, href: "/banking",
      detail: feed.rows[0].n ? `${plural(feed.rows[0].n, "bank line")} from this month or earlier still need adding or excluding.` : "Nothing waiting for review.",
    },
    {
      key: "uncategorized", label: "Sort out anything uncategorized", required: true, ok: unc.n === 0, count: unc.n, cents: Number(unc.c), href: "/accounting/accounts",
      detail: unc.n ? `${plural(unc.n, "transaction")} this month went to an Uncategorized account (${money(Number(unc.c))}). Give them a real category.` : "Everything this month has a category.",
    },
    {
      key: "undeposited", label: "Deposit payments you’ve received", required: true, ok: und === 0, count: und ? 1 : 0, cents: und, href: "/sales/deposits/new",
      detail: und ? `${money(und)} of payments were waiting to be deposited at the month’s end.` : "No payments waiting to be deposited.",
    },
    {
      key: "drafts", label: "Finish or delete drafts", required: true, ok: drafts.rows[0].n === 0, count: drafts.rows[0].n, href: "/sales",
      detail: drafts.rows[0].n ? `${plural(drafts.rows[0].n, "draft")} dated this month.` : "No drafts dated this month.",
    },
    {
      key: "overdue", label: "Look over overdue invoices", required: false, ok: od.n === 0, count: od.n, cents: Number(od.c), href: "/sales?filter=overdue",
      detail: od.n ? `${plural(od.n, "invoice")} overdue at the month’s end (${money(Number(od.c))}). Chase them, or write off any you won’t collect.` : "Nothing was overdue.",
    },
  ];
  const closedThrough = co.rows[0]?.closing_date ?? null;
  return { month, start, end, closedThrough, closed: !!closedThrough && closedThrough >= end, ready: checks.every((c) => c.ok || !c.required), checks };
}
