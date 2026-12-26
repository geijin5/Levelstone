import "server-only";
import type { Queryable } from "@/lib/db/core";
import { lowStock } from "./purchase-orders";
import { lowStock as lowShopStock } from "./stock";
import { inboxCount } from "./inbox";

/** Home: who's bought the most lately, and the short list of things that need doing */
export async function topCustomers(db: Queryable, companyId: string, today: string, days = 90, limit = 5): Promise<{ id: string; name: string; cents: number }[]> {
  return (await db.query<{ id: string; name: string; cents: string }>(
    `select c.id, c.display_name as name,
            sum(case when t.txn_type in ('credit_memo','refund_receipt') then -(t.total_cents - t.tax_cents) else t.total_cents - t.tax_cents end)::text as cents
       from transactions t join contacts c on c.id = t.contact_id
      where t.company_id = $1 and t.txn_type in ('invoice','sales_receipt','credit_memo','refund_receipt') and t.voided_at is null and t.status <> 'draft'
        and t.txn_date > $2::date - $3::int and t.txn_date <= $2::date
      group by c.id, c.display_name
     having sum(case when t.txn_type in ('credit_memo','refund_receipt') then -(t.total_cents - t.tax_cents) else t.total_cents - t.tax_cents end) > 0
      order by 3 desc limit $4`,
    [companyId, today, days, limit],
  )).rows.map((r) => ({ ...r, cents: Number(r.cents) }));
}

export type Todo = { key: string; text: string; href: string; tone: "warning" | "info" };

export async function homeTodos(db: Queryable, companyId: string, today: string, opts: { canWrite: boolean }): Promise<Todo[]> {
  const lastMonthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  const [overdue, low, inbox, closing, review, shopLow] = await Promise.all([
    db.query<{ n: number; c: string }>(
      `select count(*)::int as n, coalesce(sum(balance_cents), 0)::text as c from transactions
        where company_id = $1 and txn_type = 'invoice' and voided_at is null and status <> 'draft' and balance_cents > 0 and due_date < $2`, [companyId, today]),
    lowStock(db, companyId),
    inboxCount(db, companyId),
    db.query<{ closing_date: string | null; used: boolean }>(
      `select closing_date::text as closing_date, exists (select 1 from transactions t where t.company_id = companies.id and t.txn_date <= $2::date and t.voided_at is null and t.status <> 'draft') as used
         from companies where id = $1`, [companyId, lastMonthEnd]),
    db.query<{ n: number }>(`select count(*)::int as n from bank_feed_txns where company_id = $1 and status = 'for_review'`, [companyId]),
    lowShopStock(db, companyId),
  ]);
  const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const todos: Todo[] = [];
  if (overdue.rows[0].n) todos.push({ key: "overdue", tone: "warning", text: `${n(overdue.rows[0].n, "invoice")} overdue (${money(Number(overdue.rows[0].c))})`, href: "/sales?filter=overdue" });
  if (review.rows[0].n) todos.push({ key: "bank", tone: "info", text: `${n(review.rows[0].n, "bank line")} to review`, href: "/banking" });
  if (inbox) todos.push({ key: "inbox", tone: "info", text: `${n(inbox, "emailed bill or receipt", "emailed bills and receipts")} to add`, href: "/expenses/inbox" });
  if (low.length) todos.push({ key: "low", tone: "warning", text: low.length === 1 ? `${low[0].name} is running low` : `${low.length} products are running low`, href: opts.canWrite ? "/expenses/purchase-orders/new?low=1" : "/sales/products" });
  if (shopLow.length) todos.push({ key: "stock", tone: "warning", text: shopLow.length === 1 ? `${shopLow[0].name} is running low` : `${shopLow.length} stock items are running low`, href: "/stock/shopping" });
  const closed = closing.rows[0]?.closing_date;
  // brand-new books have no month to close yet
  if (closing.rows[0]?.used && (!closed || closed < lastMonthEnd)) {
    const name = new Date(`${lastMonthEnd}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
    todos.push({ key: "close", tone: "info", text: `${name} isn’t closed yet`, href: `/accounting/close?month=${lastMonthEnd.slice(0, 7)}` });
  }
  return todos;
}
