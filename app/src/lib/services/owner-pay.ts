import "server-only";
import { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { parseMoney } from "@/components/ui/format";
import { cashForecast } from "./cashflow";
import { moneyPlan, offSeason } from "./money-plans";

/**
 * How much the owner can safely pay themselves now: the money in the bank, less what has to go out
 * in the next 30 days (bills, repeating payments, estimated tax), the sales tax collected and not
 * yet paid, the money the slow months will need, and a cushion. What customers owe can count too,
 * if the owner says so. Already paid this month is shown alongside, from Owner draws.
 */

export type PayLine = { label: string; cents: number; href?: string };
export type OwnerPay = {
  cash_cents: number;
  out: { cents: number; items: { date: string; label: string; who: string | null; cents: number; href: string | null }[] };
  owed_in_cents: number; count_owed: boolean;
  sales_tax_cents: number;
  off_season_cents: number; has_costs: boolean;
  cushion_cents: number; cushion_suggested_cents: number; cushion_set: boolean;
  paid_this_month_cents: number;
  safe_cents: number;
};

export async function ownerPay(db: Queryable, companyId: string, today: string): Promise<OwnerPay> {
  const month = today.slice(0, 7);
  const [f, plan, off, settings, tax, drawn] = await Promise.all([
    cashForecast(db, companyId, today, 30),
    moneyPlan(db, companyId, today),
    offSeason(db, companyId, today),
    db.query<{ pay_cushion_cents: string | null; pay_count_owed: boolean }>(`select pay_cushion_cents::text, pay_count_owed from money_plans where company_id = $1`, [companyId]),
    // sales tax collected and not paid: every agency's account, and the built-in one
    db.query<{ c: string }>(
      `select coalesce(sum(e.credit_cents - e.debit_cents), 0)::text as c from ledger_entries e join accounts a on a.id = e.account_id
        where a.company_id = $1 and e.txn_date <= $2
          and (a.system_role = 'sales_tax_payable' or a.id in (select liability_account_id from tax_agencies where company_id = $1))`, [companyId, today]),
    db.query<{ c: string }>(
      `select coalesce(sum(e.debit_cents - e.credit_cents), 0)::text as c from ledger_entries e join accounts a on a.id = e.account_id
        where a.company_id = $1 and a.system_role = 'owner_draw' and e.txn_date between ($2 || '-01')::date and $3`, [companyId, month, today]),
  ]);
  const s = settings.rows[0];
  const items = f.items.filter((i) => i.cents < 0).map((i) => ({ date: i.date, label: i.label, who: i.who, cents: -i.cents, href: i.href }));
  const outCents = items.reduce((t, i) => t + i.cents, 0);
  const owedIn = f.items.filter((i) => i.cents > 0 && i.kind === "invoice").reduce((t, i) => t + i.cents, 0);
  // a month of fixed costs, as a starting cushion
  const m = Number(today.slice(5, 7));
  const suggested = plan.costs.filter((c) => c.months.includes(m)).reduce((t, c) => t + c.monthly_cents, 0);
  const cushion = s?.pay_cushion_cents != null ? Number(s.pay_cushion_cents) : suggested;
  const salesTax = Math.max(0, Number(tax.rows[0].c));
  const count = !!s?.pay_count_owed;
  const safe = f.start_cents - outCents - salesTax - off.shortfall_cents - cushion + (count ? owedIn : 0);
  return {
    cash_cents: f.start_cents, out: { cents: outCents, items }, owed_in_cents: owedIn, count_owed: count,
    sales_tax_cents: salesTax, off_season_cents: off.shortfall_cents, has_costs: off.has_costs,
    cushion_cents: cushion, cushion_suggested_cents: suggested, cushion_set: s?.pay_cushion_cents != null,
    paid_this_month_cents: Number(drawn.rows[0].c), safe_cents: safe,
  };
}

export const payInput = z.object({
  cushion: z.union([z.string(), z.number()]).nullable().optional()
    .transform((v) => (v == null || v === "" ? null : typeof v === "number" ? Math.round(v * 100) : parseMoney(v) ?? Number.NaN))
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0), "Enter an amount like 2,000, or leave it empty"),
  countOwed: z.boolean().default(false),
});
export async function savePaySettings(db: Queryable, companyId: string, raw: z.input<typeof payInput>): Promise<void> {
  const v = payInput.parse(raw);
  await db.query(`insert into money_plans (company_id, pay_cushion_cents, pay_count_owed) values ($1,$2,$3)
                  on conflict (company_id) do update set pay_cushion_cents = $2, pay_count_owed = $3`, [companyId, v.cushion ?? null, v.countOwed]);
}
