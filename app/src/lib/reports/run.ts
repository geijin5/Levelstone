import type { Queryable } from "@/lib/db/core";
import { PRESETS, isIsoDate, isUuid, rangeFor, type Preset } from "@/lib/util/periods";
import { balanceSheet, profitAndLoss, type Basis, type Report } from "@/lib/services/reports";
import { aging, generalLedger, trialBalance, type Aging, type GeneralLedger, type TrialBalance } from "@/lib/services/report-detail";
import { REPORTS } from "@/lib/reports-catalog";
import { plCustomFor } from "@/lib/services/pl-layout";

/** what the URL asks for: ?preset=&from=&to=&basis=&account=&view= */
export type ReportQuery = { preset?: string; from?: string; to?: string; basis?: string; account?: string; view?: string; layout?: string; location?: string };

/** reports read on one date rather than over a range */
export const AS_OF = new Set(["balance-sheet", "trial-balance", "ar-aging", "ap-aging"]);

export type Options = { key: string; preset: Preset; from: string; to: string; asOf: boolean; basis: Basis; accountId: string | null; detail: boolean; badRange: boolean; /** the P&L without the company's own layout */ standard: boolean;
  /** the P&L for one location: its id, or "none" for transactions with no location */ location: string | null };

/** one row of a side-by-side report: a value per column, then the total */
export type CompareRow = { kind: "header" | "account" | "total"; label: string; depth: number; strong?: boolean; accountId?: string; cents: number[] };
export type Compare = { title: string; subtitle: string; columns: string[]; rows: CompareRow[] };

export type Ran =
  | { kind: "statement"; opts: Options; report: Report }
  | { kind: "gl"; opts: Options; gl: GeneralLedger }
  | { kind: "tb"; opts: Options; tb: TrialBalance }
  | { kind: "aging"; opts: Options; aging: Aging }
  | { kind: "compare"; opts: Options; compare: Compare };

const PL_KEYS = new Set(["profit-and-loss", "profit-by-location"]);

export const reportMeta = (key: string) => REPORTS.flatMap((g) => g.items).find((r) => r.key === key) ?? null;

export function resolveOptions(key: string, q: ReportQuery, today: string, fyStartMonth: number, defaultBasis: Basis = "accrual"): Options {
  const asOf = AS_OF.has(key);
  const preset = (PRESETS.some((p) => p.key === q.preset) ? q.preset : asOf ? "this-month" : "this-fy") as Preset;
  const def = rangeFor(preset, today, fyStartMonth);
  const from = preset === "custom" && isIsoDate(q.from) ? q.from : def.from;
  let to = preset === "custom" && isIsoDate(q.to) ? q.to : def.to;
  if (asOf && preset !== "custom" && to > today) to = today;
  return {
    key, preset, from, to, asOf,
    basis: !PL_KEYS.has(key) ? "accrual" : q.basis === "cash" || q.basis === "accrual" ? q.basis : defaultBasis,
    accountId: key === "general-ledger" && isUuid(q.account) ? q.account : null,
    detail: q.view === "detail",
    badRange: !asOf && from > to,
    standard: key === "profit-and-loss" && q.layout === "standard",
    location: key === "profit-and-loss" && (q.location === "none" || isUuid(q.location)) ? q.location! : null,
  };
}

export async function runReport(db: Queryable, company: { id: string; fiscal_year_start_month: number }, opts: Options): Promise<Ran | null> {
  if (opts.badRange) return null;
  switch (opts.key) {
    case "profit-and-loss": {
      const custom = opts.standard ? undefined : await plCustomFor(db, company.id, opts.from, opts.to);
      let location: { id: string; name: string } | null = null;
      if (opts.location) {
        const name = opts.location === "none" ? "No location"
          : (await db.query<{ name: string }>(`select name from locations where id = $1 and company_id = $2`, [opts.location, company.id])).rows[0]?.name;
        if (name) location = { id: opts.location, name };
        // the mileage line isn't tied to a location, so it stays on the whole-business report
        if (location && custom) custom.extraExpenses = [];
      }
      return { kind: "statement", opts, report: await profitAndLoss(db, company.id, opts.from, opts.to, opts.basis, custom, location) };
    }
    case "profit-by-location": return { kind: "compare", opts, compare: await plByLocation(db, company.id, opts) };
    case "balance-sheet": return { kind: "statement", opts, report: await balanceSheet(db, company.id, opts.to, company.fiscal_year_start_month) };
    case "general-ledger": return { kind: "gl", opts, gl: await generalLedger(db, company.id, { from: opts.from, to: opts.to, accountId: opts.accountId, fiscalStartMonth: company.fiscal_year_start_month }) };
    case "trial-balance": return { kind: "tb", opts, tb: await trialBalance(db, company.id, opts.to, company.fiscal_year_start_month) };
    case "ar-aging": return { kind: "aging", opts, aging: await aging(db, company.id, "ar", opts.to) };
    case "ap-aging": return { kind: "aging", opts, aging: await aging(db, company.id, "ap", opts.to) };
    default: return null;
  }
}

/** the same query string, for drill-down links, the export link and the period form */
export function queryOf(o: Partial<Options> & { key?: string }): string {
  const p = new URLSearchParams();
  p.set("preset", "custom");
  if (o.from && !o.asOf) p.set("from", o.from);
  if (o.to) p.set("to", o.to);
  if (o.basis) p.set("basis", o.basis);
  if (o.accountId) p.set("account", o.accountId);
  if (o.detail) p.set("view", "detail");
  if (o.standard) p.set("layout", "standard");
  if (o.location) p.set("location", o.location);
  return p.toString();
}

/** link from an account row on a statement to its lines in the general ledger, for the same period */
export function drillHref(o: Options, accountId: string, fyStart: string): string {
  // a balance on a date is everything up to it: show this fiscal year's lines with the opening balance
  const from = o.asOf ? fyStart : o.from;
  return `/reports/general-ledger?${queryOf({ from, to: o.to, accountId })}`;
}

/**
 * Profit and loss with a column per location, one for transactions with no location (when there
 * are any), and the total. The whole-business report gives the rows; each column fills them in.
 */
async function plByLocation(db: Queryable, companyId: string, opts: Options): Promise<Compare> {
  const locs = (await db.query<{ id: string; name: string }>(
    `select l.id, l.name from locations l where l.company_id = $1
        and (l.is_active or exists (select 1 from transactions t where t.location_id = l.id and t.txn_date between $2 and $3))
      order by lower(l.name)`,
    [companyId, opts.from, opts.to],
  )).rows;
  const all = await profitAndLoss(db, companyId, opts.from, opts.to, opts.basis);
  const parts = await Promise.all([...locs.map((l) => ({ id: l.id, name: l.name })), { id: "none", name: "No location" }]
    .map(async (l) => ({ ...l, report: await profitAndLoss(db, companyId, opts.from, opts.to, opts.basis, undefined, l) })));
  const cols = parts.filter((p) => p.id !== "none" || p.report.rows.some((r) => r.kind === "account" && r.cents !== 0));
  const valueIn = (rep: (typeof parts)[number]["report"], row: (typeof all.rows)[number]): number => {
    if (row.kind === "account") return (rep.rows.find((r) => r.kind === "account" && r.accountId === row.accountId) as { cents: number } | undefined)?.cents ?? 0;
    if (row.kind === "total") return (rep.rows.find((r) => r.kind === "total" && r.label === row.label) as { cents: number } | undefined)?.cents ?? 0;
    return 0;
  };
  return {
    title: "Profit and loss by location",
    subtitle: `${opts.from} to ${opts.to} · ${opts.basis === "cash" ? "Cash" : "Accrual"} basis`,
    columns: [...cols.map((c) => c.name), "Total"],
    rows: all.rows.map((r) => ({
      kind: r.kind, label: r.label, depth: r.depth, strong: r.kind === "total" ? r.strong : undefined, accountId: r.kind === "account" ? r.accountId : undefined,
      cents: r.kind === "header" ? [] : [...cols.map((c) => valueIn(c.report, r)), r.cents],
    })),
  };
}
