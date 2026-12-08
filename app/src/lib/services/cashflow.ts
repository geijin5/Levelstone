import "server-only";
import type { Queryable } from "@/lib/db/core";
import { nextDate, type Unit } from "./recurring";
import { estTaxFigures, estTaxOf, installments } from "./estimated-tax";

/**
 * Cash-flow forecast: today's bank balances, plus money owed to you on its due date, less bills
 * on theirs, recurring invoices, bills and expenses on their next dates, and estimated tax.
 *
 * It's a forecast, so it assumes customers pay on time. Invoices already overdue are counted as
 * arriving today, but shown separately ("overdue, may be late") so you can judge them yourself.
 * Credit cards aren't counted as cash: paying the card is what moves money, and that shows up
 * as a bill or transfer you record.
 */
export type FlowItem = {
  date: string; kind: "invoice" | "bill" | "recurring_in" | "recurring_out" | "estimated_tax";
  label: string; who: string | null; cents: number; // + in, − out
  href: string | null; overdue?: boolean;
};
export type ForecastWeek = { start: string; end: string; in_cents: number; out_cents: number; balance_cents: number };
export type Forecast = {
  today: string; days: number; start_cents: number; end_cents: number;
  low: { date: string; cents: number }; overdue_in_cents: number;
  weeks: ForecastWeek[]; items: FlowItem[];
};

const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export async function cashForecast(db: Queryable, companyId: string, today: string, days: 30 | 60 | 90 = 90): Promise<Forecast> {
  const end = addDays(today, days - 1);
  const [cash, open, rec, co] = await Promise.all([
    db.query<{ c: string }>(
      `select coalesce(sum(e.debit_cents - e.credit_cents), 0)::text as c from ledger_entries e join accounts a on a.id = e.account_id
        where a.company_id = $1 and a.account_type = 'bank' and e.txn_date <= $2`, [companyId, today]),
    db.query<{ id: string; txn_type: string; doc_number: string | null; due_date: string; balance_cents: string; who: string | null }>(
      `select t.id, t.txn_type, t.doc_number, coalesce(t.due_date, t.txn_date)::text as due_date, t.balance_cents::text as balance_cents, c.display_name as who
         from transactions t left join contacts c on c.id = t.contact_id
        where t.company_id = $1 and t.txn_type in ('invoice','bill') and t.voided_at is null and t.status <> 'draft' and t.balance_cents > 0
          and coalesce(t.due_date, t.txn_date) <= $2`, [companyId, end]),
    db.query<{ id: string; name: string; txn_type: "invoice" | "bill" | "expense"; template: { dueDays?: number }; interval_unit: Unit; interval_every: number; day_of_month: number | null;
      next_run_on: string | null; end_date: string | null; max_occurrences: number | null; occurrences: number; amount_cents: string; who: string | null }>(
      `select r.id, r.name, r.txn_type, r.template, r.interval_unit, r.interval_every, r.day_of_month, r.next_run_on::text as next_run_on, r.end_date::text as end_date,
              r.max_occurrences, r.occurrences, c.display_name as who,
              coalesce((select sum(coalesce((l->>'amountCents')::numeric, (l->>'qty')::numeric * (l->>'rateCents')::numeric)) from jsonb_array_elements(r.template->'lines') l), 0)::bigint::text as amount_cents
         from recurring_templates r left join contacts c on c.id = coalesce(r.template->>'customerId', r.template->>'vendorId', r.template->>'payeeId')::uuid
        where r.company_id = $1 and r.kind = 'scheduled' and r.is_active and r.next_run_on is not null`, [companyId]),
    db.query<{ entity_type: string | null; settings: Record<string, unknown> | null }>(`select entity_type, settings from companies where id = $1`, [companyId]),
  ]);

  const items: FlowItem[] = [];
  for (const t of open.rows) {
    const inv = t.txn_type === "invoice";
    const overdue = t.due_date < today;
    items.push({
      date: overdue ? today : t.due_date, kind: inv ? "invoice" : "bill", label: `${inv ? "Invoice" : "Bill"}${t.doc_number ? ` ${t.doc_number}` : ""}`, who: t.who,
      cents: (inv ? 1 : -1) * Number(t.balance_cents), href: `/${inv ? "sales/invoices" : "expenses/bills"}/${t.id}`, overdue,
    });
  }
  for (const r of rec.rows) {
    let date = r.next_run_on!, n = r.occurrences;
    const amount = Number(r.amount_cents);
    if (!amount) continue;
    for (let guard = 0; guard < 400 && date <= end; guard++) {
      if (r.end_date && date > r.end_date) break;
      if (r.max_occurrences != null && n >= r.max_occurrences) break;
      // an invoice or bill is paid at its due date, an expense on the day
      const lands = r.txn_type === "expense" ? date : addDays(date, Number(r.template?.dueDays ?? 0));
      if (lands >= today && lands <= end) {
        const isIn = r.txn_type === "invoice";
        items.push({ date: lands, kind: isIn ? "recurring_in" : "recurring_out", label: `Recurring: ${r.name}`, who: r.who, cents: (isIn ? 1 : -1) * amount, href: `/settings/recurring/${r.id}` });
      }
      date = nextDate(date, r.interval_unit, r.interval_every, r.day_of_month);
      n++;
    }
  }
  const est = estTaxOf(co.rows[0]?.settings);
  if (est.enabled) {
    const y = Number(today.slice(0, 4));
    const due = [...installments(y - 1, co.rows[0]?.entity_type ?? null), ...installments(y, co.rows[0]?.entity_type ?? null)].filter((i) => i.due >= today && i.due <= end);
    for (const inst of due) {
      // a quarter's share of the year's set-aside so far (the through-date may still be ahead)
      const f = await estTaxFigures(db, companyId, { ...inst, through: inst.through < today ? inst.through : today }, est.percent);
      const cents = Math.round(f.setAsideCents / inst.quarter);
      if (cents > 0) items.push({ date: inst.due, kind: "estimated_tax", label: `Estimated tax, Q${inst.quarter} ${inst.year}`, who: "IRS", cents: -cents, href: "/settings/automation" });
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || b.cents - a.cents);

  const start = Number(cash.rows[0].c);
  let bal = start, low = { date: today, cents: start };
  const byDay = new Map<string, number>();
  for (const i of items) byDay.set(i.date, (byDay.get(i.date) ?? 0) + i.cents);
  for (let d = today; d <= end; d = addDays(d, 1)) {
    bal += byDay.get(d) ?? 0;
    if (bal < low.cents) low = { date: d, cents: bal };
  }
  const weeks: ForecastWeek[] = [];
  let running = start;
  for (let s = today; s <= end; s = addDays(s, 7)) {
    const e = addDays(s, 6) < end ? addDays(s, 6) : end;
    const inW = items.filter((i) => i.date >= s && i.date <= e);
    const inC = inW.filter((i) => i.cents > 0).reduce((x, i) => x + i.cents, 0), outC = inW.filter((i) => i.cents < 0).reduce((x, i) => x - i.cents, 0);
    running += inC - outC;
    weeks.push({ start: s, end: e, in_cents: inC, out_cents: outC, balance_cents: running });
  }
  return {
    today, days, start_cents: start, end_cents: running, low, weeks, items,
    overdue_in_cents: items.filter((i) => i.overdue && i.cents > 0).reduce((x, i) => x + i.cents, 0),
  };
}
