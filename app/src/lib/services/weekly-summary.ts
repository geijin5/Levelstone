import "server-only";
import { z } from "zod";
import { BRAND_COLORS } from "@/lib/brand";
import type { Queryable } from "@/lib/db/core";
import { appUrl } from "@/lib/auth/session";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { bankAccounts } from "./banking";
import { companyToday } from "./company";
import { homeTodos, type Todo } from "./dashboard";
import { UserError } from "./lists";
import { listLocations } from "./locations";
import { profitAndLoss, type Basis } from "./reports";
import { longDate, yearEndRecipients } from "./year-end";

/**
 * The weekly summary: Monday to Sunday just gone, to the business (its email, else its admins).
 * Off until an admin turns it on. Sent by the daily job on Monday, or up to two days late when
 * that run was missed.
 */
export const weeklyInput = z.object({ enabled: z.boolean() });
export type WeeklySettings = z.infer<typeof weeklyInput>;
export const weeklyOf = (settings: Record<string, unknown> | null | undefined): WeeklySettings => {
  const r = weeklyInput.safeParse(settings?.weekly_summary);
  return r.success ? r.data : { enabled: false };
};

const CATCH_UP_DAYS = 2;
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** days since Monday */
const sinceMonday = (s: string) => (new Date(`${s}T00:00:00Z`).getUTCDay() + 6) % 7;

/** the last full Monday-to-Sunday week before `today` */
export function lastWeek(today: string): { from: string; to: string } {
  const monday = addDays(today, -sinceMonday(today));
  return { from: addDays(monday, -7), to: addDays(monday, -1) };
}

type Sums = { income: number; net: number };
export type WeeklyFigures = {
  from: string; to: string;
  week: Sums; before: Sums;
  /** by shop, when there's more than one line to show */
  locations: { name: string; income: number; before: number }[];
  banks: { name: string; cents: number }[]; cashCents: number; owedOnCardsCents: number;
  todos: Todo[];
};

export async function weeklyFigures(db: Queryable, companyId: string, today: string): Promise<WeeklyFigures> {
  const { from, to } = lastWeek(today);
  const pf = addDays(from, -7), pt = addDays(from, -1);
  const c = (await db.query<{ accounting_method: string }>(`select accounting_method from companies where id = $1`, [companyId])).rows[0];
  const basis: Basis = c?.accounting_method === "cash" ? "cash" : "accrual";
  const sums = async (a: string, b: string, loc?: { id: string; name: string }): Promise<Sums> => {
    const pl = await profitAndLoss(db, companyId, a, b, basis, undefined, loc);
    const inc = pl.rows.find((r) => r.kind === "total" && r.label === "Total income");
    return { income: inc?.kind === "total" ? inc.cents : 0, net: pl.netIncome };
  };
  const [week, before, shops, accounts, todos] = await Promise.all([
    sums(from, to), sums(pf, pt), listLocations(db, companyId), bankAccounts(db, companyId), homeTodos(db, companyId, today, { canWrite: true }),
  ]);
  const locations: WeeklyFigures["locations"] = [];
  if (shops.length) {
    for (const l of [...shops, { id: "none", name: "No location" }]) {
      const [w, b] = [await sums(from, to, l), await sums(pf, pt, l)];
      if (l.id !== "none" || w.income || b.income) locations.push({ name: l.name, income: w.income, before: b.income });
    }
  }
  const banks = accounts.filter((a) => a.account_type === "bank").map((a) => ({ name: a.name, cents: a.book_cents }));
  return {
    from, to, week, before, locations,
    banks: banks.filter((b) => b.cents !== 0),
    cashCents: banks.reduce((s, b) => s + b.cents, 0),
    owedOnCardsCents: accounts.filter((a) => a.account_type === "credit_card").reduce((s, a) => s + a.book_cents, 0),
    todos,
  };
}

const money = (c: number) => (c < 0 ? "-" : "") + (Math.abs(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const against = (now: number, then: number) => (now === then ? "the same as the week before" : `${money(Math.abs(now - then))} ${now > then ? "more" : "less"} than the week before`);

export type WeeklyResult = { status: "sent"; to: string[] } | { status: "already_sent" } | { status: "no_recipient" } | { status: "failed"; error: string };

export async function sendWeeklySummary(db: Queryable, companyId: string, today: string, opts: { manual?: boolean; transport?: Transport; backoffMs?: number[] } = {}): Promise<WeeklyResult> {
  const c = (await db.query<{ name: string }>(`select name from companies where id = $1`, [companyId])).rows[0];
  if (!c) throw new UserError("Those books no longer exist");
  const { to } = await yearEndRecipients(db, companyId);
  if (!to.length) return { status: "no_recipient" };
  const f = await weeklyFigures(db, companyId, today);
  const subject = `${c.name}: your week, ${longDate(f.from)} to ${longDate(f.to)}`;
  const claimed = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'weekly_summary', $2, $3, $4)
     on conflict (idempotency_key) do nothing returning id`,
    [companyId, to, subject, `weekly:${companyId}:${f.from}${opts.manual ? `:manual:${Date.now()}` : ""}`],
  );
  if (!claimed.rows[0]) return { status: "already_sent" };

  const url = appUrl();
  const sections: { title: string; rows: [string, string][] }[] = [
    { title: "Last week", rows: [["Income", `${money(f.week.income)} (${against(f.week.income, f.before.income)})`], ["Profit", `${money(f.week.net)} (${against(f.week.net, f.before.net)})`]] },
    ...(f.locations.length ? [{ title: "Income by location", rows: f.locations.map((l): [string, string] => [l.name, `${money(l.income)} (${money(l.before)} the week before)`]) }] : []),
    { title: "In the bank now, by your books", rows: [...f.banks.map((b): [string, string] => [b.name, money(b.cents)]), ["Total", money(f.cashCents)], ...(f.owedOnCardsCents ? [["Owed on cards", money(f.owedOnCardsCents)] as [string, string]] : [])] },
  ];
  const caution = "Bank lines you haven't reviewed yet aren't counted in these figures.";
  const text = [
    `${c.name}, ${longDate(f.from)} to ${longDate(f.to)}`,
    ...sections.map((s) => [s.title, ...s.rows.map(([k, v]) => `  ${k}: ${v}`)].join("\n")),
    f.todos.length ? ["Needs attention", ...f.todos.map((t) => `  ${t.text}: ${url}${t.href}`)].join("\n") : "Nothing needs your attention.",
    caution,
    `Open your books: ${url}`,
    `Turn this email off: ${url}/settings/automation`,
  ].join("\n\n");
  const link = (href: string, label: string, color: string = BRAND_COLORS.accent) => `<a href="${escapeHtml(url + href)}" style="color:${color}">${escapeHtml(label)}</a>`;
  const h = (s: string) => `<h2 style="font-size:15px;margin:24px 0 6px">${escapeHtml(s)}</h2>`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink};max-width:560px">`
    + `<p><strong>${escapeHtml(c.name)}</strong><br>${longDate(f.from)} to ${longDate(f.to)}</p>`
    + sections.map((s) => h(s.title) + `<table style="width:100%;border-collapse:collapse">${s.rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;border-bottom:1px solid ${BRAND_COLORS.border};vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 0;border-bottom:1px solid ${BRAND_COLORS.border};text-align:right">${escapeHtml(v)}</td></tr>`).join("")}</table>`).join("")
    + (f.todos.length ? h("Needs attention") + `<ul style="padding-left:20px;margin:0">${f.todos.map((t) => `<li>${link(t.href, t.text)}</li>`).join("")}</ul>` : `<p>Nothing needs your attention.</p>`)
    + `<p style="color:${BRAND_COLORS.muted}">${escapeHtml(caution)}</p>`
    + `<p>${link("/", "Open your books")}</p><p>${link("/settings/automation", "Turn this email off", BRAND_COLORS.muted)}</p></div>`;
  const d = await deliverEach(opts.transport ?? getTransport(), to, { subject, text, html, tag: "weekly_summary" }, opts.backoffMs);
  await recordDelivery(db, claimed.rows[0].id, d);
  return d.delivered.length ? { status: "sent", to: d.delivered } : { status: "failed", error: d.last };
}

/** the daily run */
export async function runWeeklySummary(base: Queryable, opts: { now?: Date; transport?: Transport; backoffMs?: number[] } = {}): Promise<{ sent: number; failures: number }> {
  const cos = (await base.query<{ id: string; timezone: string; settings: Record<string, unknown> }>(`select id, timezone, settings from companies`)).rows;
  let sent = 0, failures = 0;
  for (const c of cos) {
    if (!weeklyOf(c.settings).enabled) continue;
    const today = companyToday(c, opts.now);
    if (sinceMonday(today) > CATCH_UP_DAYS) continue;
    try {
      const r = await sendWeeklySummary(base, c.id, today, opts);
      if (r.status === "sent") sent++;
      if (r.status === "failed") { failures++; console.error(`weekly summary for ${c.id} not sent: ${r.error}`); }
    } catch (e) {
      failures++;
      console.error(`weekly summary for ${c.id} failed: ${(e as Error).message}`);
    }
  }
  return { sent, failures };
}

/** admins only (RLS on companies) */
export async function setWeeklySettings(db: Queryable, companyId: string, input: z.input<typeof weeklyInput>): Promise<void> {
  const s = weeklyInput.parse(input);
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('weekly_summary', $2::jsonb) where id = $1 returning id`, [companyId, JSON.stringify(s)]);
  if (!r.rows.length) throw new UserError("Only an admin can change automatic emails.");
}
