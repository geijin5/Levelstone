import type { Queryable } from "@/lib/db/core";
import { PRESETS, isIsoDate, isUuid, rangeFor, type Preset } from "@/lib/util/periods";
import { balanceSheet, profitAndLoss, type Basis, type Report } from "@/lib/services/reports";
import { aging, generalLedger, trialBalance, type Aging, type GeneralLedger, type TrialBalance } from "@/lib/services/report-detail";
import { REPORTS } from "@/lib/reports-catalog";
import { plCustomFor } from "@/lib/services/pl-layout";

/** what the URL asks for: ?preset=&from=&to=&basis=&account=&view= */
export type ReportQuery = { preset?: string; from?: string; to?: string; basis?: string; account?: string; view?: string; layout?: string };

/** reports read on one date rather than over a range */
export const AS_OF = new Set(["balance-sheet", "trial-balance", "ar-aging", "ap-aging"]);

export type Options = { key: string; preset: Preset; from: string; to: string; asOf: boolean; basis: Basis; accountId: string | null; detail: boolean; badRange: boolean; /** the P&L without the company's own layout */ standard: boolean };

export type Ran =
  | { kind: "statement"; opts: Options; report: Report }
  | { kind: "gl"; opts: Options; gl: GeneralLedger }
  | { kind: "tb"; opts: Options; tb: TrialBalance }
  | { kind: "aging"; opts: Options; aging: Aging };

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
    basis: key !== "profit-and-loss" ? "accrual" : q.basis === "cash" || q.basis === "accrual" ? q.basis : defaultBasis,
    accountId: key === "general-ledger" && isUuid(q.account) ? q.account : null,
    detail: q.view === "detail",
    badRange: !asOf && from > to,
    standard: key === "profit-and-loss" && q.layout === "standard",
  };
}

export async function runReport(db: Queryable, company: { id: string; fiscal_year_start_month: number }, opts: Options): Promise<Ran | null> {
  if (opts.badRange) return null;
  switch (opts.key) {
    case "profit-and-loss": {
      const custom = opts.standard ? undefined : await plCustomFor(db, company.id, opts.from, opts.to);
      return { kind: "statement", opts, report: await profitAndLoss(db, company.id, opts.from, opts.to, opts.basis, custom) };
    }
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
  return p.toString();
}

/** link from an account row on a statement to its lines in the general ledger, for the same period */
export function drillHref(o: Options, accountId: string, fyStart: string): string {
  // a balance on a date is everything up to it: show this fiscal year's lines with the opening balance
  const from = o.asOf ? fyStart : o.from;
  return `/reports/general-ledger?${queryOf({ from, to: o.to, accountId })}`;
}
