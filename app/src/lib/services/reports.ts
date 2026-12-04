import type { Queryable } from "@/lib/db/core";
import { ACCOUNT_TYPE_ORDER, DEBIT_NORMAL, sortAccountTree, type AccountType } from "./lists";

/**
 * Reports read ledger_entries only (architecture.md: "Reports read only ledger_entries").
 * Accrual or cash basis. Cash basis re-times invoices and bills: each counts when (and in proportion
 * to how much) it's paid. Everything that doesn't touch A/R or A/P counts on its own date either way.
 * Credit memos and vendor credits applied to a document aren't re-timed (they count as unpaid).
 */
export type Basis = "accrual" | "cash";

export type ReportRow =
  | { kind: "header"; label: string; depth: number }
  | { kind: "account"; label: string; accountId: string; depth: number; cents: number; hasChildren: boolean; ownCents: number }
  | { kind: "total"; label: string; depth: number; cents: number; strong?: boolean };

type Bal = { id: string; name: string; number: string | null; account_type: AccountType; parent_id: string | null; net_debit: number };

async function balances(db: Queryable, companyId: string, from: string | null, to: string, types: AccountType[]): Promise<Bal[]> {
  const r = await db.query<Bal>(
    `select a.id, a.name, a.number, a.account_type, a.parent_id,
            coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint as net_debit
       from accounts a
       left join ledger_entries l on l.account_id = a.id
            and l.txn_date <= $3::date and ($2::date is null or l.txn_date >= $2::date)
      where a.company_id = $1 and a.account_type = any($4)
      group by a.id`,
    [companyId, from, to, types],
  );
  return r.rows.map((x) => ({ ...x, net_debit: Number(x.net_debit) }));
}

/** cash basis: entries of documents that touch neither A/R nor A/P as they are, plus each invoice's
 *  and bill's own entries scaled by the share of it paid by payments dated in the range */
async function cashBalances(db: Queryable, companyId: string, from: string | null, to: string, types: AccountType[]): Promise<Bal[]> {
  const r = await db.query<Bal>(
    `with arap as (
       select distinct l.transaction_id as id from ledger_entries l join accounts a on a.id = l.account_id
        where l.company_id = $1 and a.account_type in ('accounts_receivable','accounts_payable')),
     paid as (
       select k.to_transaction_id as doc, sum(k.amount_cents) as amt
         from transaction_links k join transactions p on p.id = k.from_transaction_id
        where k.company_id = $1 and k.link_type = 'payment_application' and p.voided_at is null
          and p.txn_date <= $3::date and ($2::date is null or p.txn_date >= $2::date)
        group by k.to_transaction_id),
     moves as (
       select l.account_id, (l.debit_cents - l.credit_cents)::numeric as n
         from ledger_entries l
        where l.company_id = $1 and l.txn_date <= $3::date and ($2::date is null or l.txn_date >= $2::date)
          and l.transaction_id not in (select id from arap)
       union all
       select l.account_id, (l.debit_cents - l.credit_cents)::numeric * paid.amt / nullif(t.total_cents, 0)
         from paid join transactions t on t.id = paid.doc join ledger_entries l on l.transaction_id = t.id
        where t.voided_at is null)
     select a.id, a.name, a.number, a.account_type, a.parent_id, coalesce(round(sum(m.n)), 0)::bigint as net_debit
       from accounts a left join moves m on m.account_id = a.id
      where a.company_id = $1 and a.account_type = any($4)
      group by a.id`,
    [companyId, from, to, types],
  );
  return r.rows.map((x) => ({ ...x, net_debit: Number(x.net_debit) }));
}

/** sign so the section total reads naturally: income and liabilities positive when credit */
const natural = (b: Bal) => (DEBIT_NORMAL.has(b.account_type) ? b.net_debit : -b.net_debit);

/** account rows for one section with sub-account roll-up; hides accounts with no activity anywhere in their subtree */
function sectionRows(bals: Bal[], depth: number): { rows: ReportRow[]; total: number } {
  const sorted = sortAccountTree(bals);
  const own = new Map(sorted.map((b) => [b.id, natural(b)]));
  const children = new Map<string, string[]>();
  for (const b of sorted) if (b.parent_id && own.has(b.parent_id)) children.set(b.parent_id, [...(children.get(b.parent_id) ?? []), b.id]);
  const rolled = new Map<string, number>();
  const roll = (id: string): number => {
    if (rolled.has(id)) return rolled.get(id)!;
    const v = (own.get(id) ?? 0) + (children.get(id) ?? []).reduce((s, c) => s + roll(c), 0);
    rolled.set(id, v);
    return v;
  };
  const rows: ReportRow[] = [];
  let total = 0;
  for (const b of sorted) {
    const cents = roll(b.id);
    const hasActivity = cents !== 0 || (own.get(b.id) ?? 0) !== 0 || (children.get(b.id) ?? []).some((c) => roll(c) !== 0);
    if (!hasActivity) continue;
    rows.push({ kind: "account", label: b.number ? `${b.number} ${b.name}` : b.name, accountId: b.id, depth: depth + b.depth, cents, ownCents: own.get(b.id) ?? 0, hasChildren: (children.get(b.id) ?? []).length > 0 });
    if (b.depth === 0) total += cents;
  }
  return { rows, total };
}

export type Report = { title: string; subtitle: string; rows: ReportRow[]; checks?: { label: string; ok: boolean }[] };

export async function profitAndLoss(db: Queryable, companyId: string, from: string, to: string, basis: Basis = "accrual"): Promise<Report & { netIncome: number }> {
  const groups: { label: string; types: AccountType[] }[] = [
    { label: "Income", types: ["income"] },
    { label: "Cost of goods sold", types: ["cost_of_goods_sold"] },
    { label: "Expenses", types: ["expense"] },
    { label: "Other income", types: ["other_income"] },
    { label: "Other expenses", types: ["other_expense"] },
  ];
  const all = await (basis === "cash" ? cashBalances : balances)(db, companyId, from, to, groups.flatMap((g) => g.types));
  const sec = Object.fromEntries(groups.map((g) => [g.label, sectionRows(all.filter((b) => g.types.includes(b.account_type)), 1)]));
  const rows: ReportRow[] = [];
  const push = (label: string) => {
    rows.push({ kind: "header", label, depth: 0 }, ...sec[label].rows, { kind: "total", label: `Total ${label.toLowerCase()}`, depth: 0, cents: sec[label].total });
  };
  push("Income");
  if (sec["Cost of goods sold"].rows.length) push("Cost of goods sold");
  const gross = sec["Income"].total - sec["Cost of goods sold"].total;
  rows.push({ kind: "total", label: "Gross profit", depth: 0, cents: gross, strong: true });
  push("Expenses");
  const operating = gross - sec["Expenses"].total;
  rows.push({ kind: "total", label: "Net operating income", depth: 0, cents: operating, strong: true });
  if (sec["Other income"].rows.length) push("Other income");
  if (sec["Other expenses"].rows.length) push("Other expenses");
  const net = operating + sec["Other income"].total - sec["Other expenses"].total;
  rows.push({ kind: "total", label: "Net income", depth: 0, cents: net, strong: true });
  return { title: "Profit and loss", subtitle: `${from} to ${to} · ${basis === "cash" ? "Cash" : "Accrual"} basis`, rows, netIncome: net };
}

/** first day of the fiscal year containing `date` */
export function fiscalYearStart(date: string, startMonth: number): string {
  const [y, m] = date.split("-").map(Number);
  const year = m >= startMonth ? y : y - 1;
  return `${year}-${String(startMonth).padStart(2, "0")}-01`;
}

function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

export async function balanceSheet(db: Queryable, companyId: string, asOf: string, fiscalStartMonth: number): Promise<Report & { totals: { assets: number; liabilities: number; equity: number } }> {
  const assetTypes: AccountType[] = ["bank", "accounts_receivable", "other_current_asset", "fixed_asset", "other_asset"];
  const liabTypes: AccountType[] = ["accounts_payable", "credit_card", "other_current_liability", "long_term_liability"];
  const bals = await balances(db, companyId, null, asOf, [...assetTypes, ...liabTypes, "equity"]);
  const fyStart = fiscalYearStart(asOf, fiscalStartMonth);
  const thisYear = await profitAndLoss(db, companyId, fyStart, asOf);
  const priorYears = await profitAndLoss(db, companyId, "0001-01-01", dayBefore(fyStart));

  const rows: ReportRow[] = [];
  rows.push({ kind: "header", label: "Assets", depth: 0 });
  let assets = 0;
  for (const t of assetTypes) {
    const s = sectionRows(bals.filter((b) => b.account_type === t), 1);
    rows.push(...s.rows);
    assets += s.total;
  }
  rows.push({ kind: "total", label: "Total assets", depth: 0, cents: assets, strong: true });

  rows.push({ kind: "header", label: "Liabilities", depth: 0 });
  let liabilities = 0;
  for (const t of liabTypes) {
    const s = sectionRows(bals.filter((b) => b.account_type === t), 1);
    rows.push(...s.rows);
    liabilities += s.total;
  }
  rows.push({ kind: "total", label: "Total liabilities", depth: 0, cents: liabilities });

  rows.push({ kind: "header", label: "Equity", depth: 0 });
  const eq = sectionRows(bals.filter((b) => b.account_type === "equity"), 1);
  rows.push(...eq.rows);
  // retained earnings = every prior fiscal year's net income, computed (never posted by hand)
  if (priorYears.netIncome !== 0) rows.push({ kind: "account", label: "Retained earnings (prior years)", accountId: "", depth: 1, cents: priorYears.netIncome, ownCents: priorYears.netIncome, hasChildren: false });
  rows.push({ kind: "account", label: "Net income (this fiscal year)", accountId: "", depth: 1, cents: thisYear.netIncome, ownCents: thisYear.netIncome, hasChildren: false });
  const equity = eq.total + priorYears.netIncome + thisYear.netIncome;
  rows.push({ kind: "total", label: "Total equity", depth: 0, cents: equity });
  rows.push({ kind: "total", label: "Total liabilities and equity", depth: 0, cents: liabilities + equity, strong: true });

  return {
    title: "Balance sheet",
    subtitle: `As of ${asOf} · Accrual basis`,
    rows,
    totals: { assets, liabilities, equity },
    checks: [{ label: "Assets equal liabilities plus equity", ok: assets === liabilities + equity }],
  };
}

export { ACCOUNT_TYPE_ORDER };
