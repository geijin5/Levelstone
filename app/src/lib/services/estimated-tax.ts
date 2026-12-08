import "server-only";
import { z } from "zod";
import { BRAND_COLORS } from "@/lib/brand";
import type { Queryable } from "@/lib/db/core";
import { appUrl } from "@/lib/auth/session";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { companyToday } from "./company";
import { UserError } from "./lists";
import { mileageSummary, milesText } from "./mileage";
import { getPlLayout } from "./pl-layout";
import { profitAndLoss, type Basis } from "./reports";
import { longDate, yearEndRecipients } from "./year-end";

/**
 * Quarterly estimated tax reminders to the business (its email, else its admins): a week before
 * each IRS due date, the profit for the year so far and a rough amount to have set aside, at a
 * percentage the business chooses (25% unless changed). Calendar-year dates: Apr 15, Jun 15,
 * Sep 15 and Jan 15 (Dec 15 for a C corporation), moved to Monday when they fall on a weekend.
 * It's a nudge from the books, not a tax calculation.
 */
export type EstTaxSettings = { enabled: boolean; percent: number };
export const DEFAULT_EST_TAX: EstTaxSettings = { enabled: true, percent: 25 };
export const LEAD_DAYS = 7;

export const estTaxInput = z.object({
  enabled: z.boolean(),
  percent: z.coerce.number({ message: "Enter a percentage" }).min(1, "At least 1%").max(60, "At most 60%")
    .refine((n) => Math.round(n * 10) === n * 10, "Use at most one decimal"),
});

export function estTaxOf(settings: Record<string, unknown> | null | undefined): EstTaxSettings {
  const r = estTaxInput.safeParse(settings?.estimated_tax);
  return r.success ? r.data : DEFAULT_EST_TAX;
}

const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** a Saturday or Sunday due date moves to Monday */
const weekday = (s: string) => { const w = new Date(`${s}T00:00:00Z`).getUTCDay(); return w === 6 ? addDays(s, 2) : w === 0 ? addDays(s, 1) : s; };

export type Installment = { year: number; quarter: 1 | 2 | 3 | 4; due: string; through: string; remindOn: string };

/** the four payments for tax year `y` */
export function installments(y: number, entityType: string | null): Installment[] {
  const corp = entityType === "c_corp";
  const raw: [1 | 2 | 3 | 4, string, string][] = [
    [1, ymd(y, 4, 15), ymd(y, 3, 31)],
    [2, ymd(y, 6, 15), ymd(y, 5, 31)],
    [3, ymd(y, 9, 15), ymd(y, 8, 31)],
    corp ? [4, ymd(y, 12, 15), ymd(y, 11, 30)] : [4, ymd(y + 1, 1, 15), ymd(y, 12, 31)],
  ];
  return raw.map(([quarter, d, through]) => { const due = weekday(d); return { year: y, quarter, due, through, remindOn: addDays(due, -LEAD_DAYS) }; });
}

/** the installment whose reminder window (a week before, to the due date) holds `today` */
export function installmentDue(today: string, entityType: string | null): Installment | null {
  const y = Number(today.slice(0, 4));
  return [...installments(y - 1, entityType), ...installments(y, entityType)].find((i) => today >= i.remindOn && today <= i.due) ?? null;
}

/** the next installment on or after `today` */
export function nextInstallment(today: string, entityType: string | null): Installment {
  const y = Number(today.slice(0, 4));
  return [...installments(y - 1, entityType), ...installments(y, entityType), ...installments(y + 1, entityType)].find((i) => i.due >= today)!;
}

export type EstTaxFigures = { from: string; through: string; netIncomeCents: number; mileageCents: number; miles: number; profitCents: number; percent: number; setAsideCents: number };

/** profit for the tax year up to the installment's period end, and the set-aside at the percentage */
export async function estTaxFigures(db: Queryable, companyId: string, inst: Installment, percent: number): Promise<EstTaxFigures> {
  const c = (await db.query<{ accounting_method: string }>(`select accounting_method from companies where id = $1`, [companyId])).rows[0];
  const from = ymd(inst.year, 1, 1);
  const basis: Basis = c?.accounting_method === "cash" ? "cash" : "accrual";
  const [pl, layout] = await Promise.all([profitAndLoss(db, companyId, from, inst.through, basis), getPlLayout(db, companyId)]);
  const m = layout.mileage ? await mileageSummary(db, companyId, from, inst.through) : { cents: 0, miles: 0 };
  const profitCents = pl.netIncome - m.cents;
  return { from, through: inst.through, netIncomeCents: pl.netIncome, mileageCents: m.cents, miles: m.miles, profitCents, percent, setAsideCents: Math.max(0, Math.round((profitCents * percent) / 100)) };
}

const money = (c: number) => (c < 0 ? "-" : "") + (Math.abs(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const QUARTER = ["", "first", "second", "third", "fourth"];

export type EstTaxResult = { status: "sent"; to: string[] } | { status: "already_sent" } | { status: "no_recipient" } | { status: "failed"; error: string };

export async function sendEstimatedTax(db: Queryable, companyId: string, inst: Installment, opts: { manual?: boolean; transport?: Transport; backoffMs?: number[] } = {}): Promise<EstTaxResult> {
  const c = (await db.query<{ name: string; settings: Record<string, unknown> }>(`select name, settings from companies where id = $1`, [companyId])).rows[0];
  if (!c) throw new UserError("Those books no longer exist");
  const { to } = await yearEndRecipients(db, companyId);
  if (!to.length) return { status: "no_recipient" };
  const f = await estTaxFigures(db, companyId, inst, estTaxOf(c.settings).percent);
  const subject = `${c.name}: ${QUARTER[inst.quarter]} quarter estimated tax is due ${longDate(inst.due)}`;
  const key = `est-tax:${companyId}:${inst.due}${opts.manual ? `:manual:${Date.now()}` : ""}`;
  const claimed = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'estimated_tax', $2, $3, $4)
     on conflict (idempotency_key) do nothing returning id`,
    [companyId, to, subject, key],
  );
  if (!claimed.rows[0]) return { status: "already_sent" };

  const period = `${longDate(f.from)} to ${longDate(f.through)}`;
  const profitLine = f.mileageCents
    ? `Profit for ${period}: ${money(f.profitCents)} (net income ${money(f.netIncomeCents)} less ${money(f.mileageCents)} for ${milesText(f.miles)} of business driving).`
    : `Profit for ${period}: ${money(f.profitCents)}.`;
  const aside = f.profitCents > 0
    ? `At ${f.percent}%, that's about ${money(f.setAsideCents)} to have paid in estimated tax for ${inst.year} so far. Take off what you've already paid this year and pay the rest by ${longDate(inst.due)}.`
    : `There's no profit for the year so far, so there may be nothing to pay this quarter.`;
  const url = appUrl();
  const text = [
    `Your ${QUARTER[inst.quarter]} quarter estimated tax payment for ${inst.year} is due ${longDate(inst.due)}.`,
    profitLine,
    aside,
    "Pay federal estimated tax at https://www.irs.gov/payments (Direct Pay or EFTPS). Your state may want a payment too.",
    "This is a rough figure from your books, not tax advice: self-employment tax, deductions and paying based on last year's tax can change what you owe. Your tax preparer can work out the exact amount.",
    `Change the percentage or turn these reminders off: ${url}/settings/automation`,
  ].join("\n\n");
  const p = (s: string, muted = false) => `<p${muted ? ` style="color:${BRAND_COLORS.muted}"` : ""}>${s}</p>`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + p(`Your ${QUARTER[inst.quarter]} quarter estimated tax payment for ${inst.year} is due <strong>${longDate(inst.due)}</strong>.`)
    + p(escapeHtml(profitLine))
    + p(f.profitCents > 0 ? `At ${f.percent}%, that's about <strong>${money(f.setAsideCents)}</strong> to have paid in estimated tax for ${inst.year} so far. Take off what you've already paid this year and pay the rest by ${longDate(inst.due)}.` : escapeHtml(aside))
    + p(`Pay federal estimated tax at <a href="https://www.irs.gov/payments" style="color:${BRAND_COLORS.accent}">irs.gov/payments</a> (Direct Pay or EFTPS). Your state may want a payment too.`)
    + p("This is a rough figure from your books, not tax advice: self-employment tax, deductions and paying based on last year's tax can change what you owe. Your tax preparer can work out the exact amount.", true)
    + p(`<a href="${url}/settings/automation" style="color:${BRAND_COLORS.muted}">Change the percentage or turn these reminders off</a>`, true)
    + `</div>`;
  const d = await deliverEach(opts.transport ?? getTransport(), to, { subject, text, html, tag: "estimated_tax" }, opts.backoffMs);
  await recordDelivery(db, claimed.rows[0].id, d);
  return d.delivered.length ? { status: "sent", to: d.delivered } : { status: "failed", error: d.last };
}

/** the daily run: companies with reminders on, a week before each due date (catching missed days) */
export async function runEstimatedTax(base: Queryable, opts: { now?: Date; transport?: Transport; backoffMs?: number[] } = {}): Promise<{ sent: number; failures: number }> {
  const cos = (await base.query<{ id: string; timezone: string; settings: Record<string, unknown>; entity_type: string | null; created_on: string }>(
    `select id, timezone, settings, entity_type, (created_at at time zone timezone)::date::text as created_on from companies where coalesce(entity_type, '') <> 'nonprofit'`,
  )).rows;
  let sent = 0, failures = 0;
  for (const c of cos) {
    if (!estTaxOf(c.settings).enabled) continue;
    const today = companyToday(c, opts.now);
    const inst = installmentDue(today, c.entity_type);
    if (!inst || c.created_on > inst.through) continue; // books started after the period: nothing to go on
    try {
      const r = await sendEstimatedTax(base, c.id, inst, { transport: opts.transport, backoffMs: opts.backoffMs });
      if (r.status === "sent") sent++;
      if (r.status === "failed") { failures++; console.error(`estimated tax for ${c.id} not sent: ${r.error}`); }
    } catch (e) {
      failures++;
      console.error(`estimated tax for ${c.id} failed: ${(e as Error).message}`);
    }
  }
  return { sent, failures };
}

/** admins only (RLS on companies) */
export async function setEstTaxSettings(db: Queryable, companyId: string, input: z.input<typeof estTaxInput>): Promise<EstTaxSettings> {
  const s = estTaxInput.parse(input);
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('estimated_tax', $2::jsonb) where id = $1 returning id`, [companyId, JSON.stringify(s)]);
  if (!r.rows.length) throw new UserError("Only an admin can change automatic emails.");
  return s;
}
