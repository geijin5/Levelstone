import "server-only";
import type { Queryable } from "@/lib/db/core";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import { appUrl } from "@/lib/auth/session";
import { getTransport, type Attachment, type Transport } from "@/lib/email/transport";
import { renderPackPdf, type PdfRow, type PdfTable } from "@/lib/pdf/tables";
import { csvOf } from "@/lib/reports/csv";
import { balanceSheet, profitAndLoss, type Basis, type ReportRow } from "./reports";
import { getPlLayout, plCustomFor } from "./pl-layout";
import { mileageSummary, milesText, ratesText, type MileageSummary } from "./mileage";
import { trialBalance } from "./report-detail";
import { companyToday } from "./company";
import { loadLogo } from "./logo";
import { UserError } from "./lists";
import {
  FORMS_YEAR, NOT_ON_FORM, TAX_ACCOUNT_TYPES, TAX_FORMS, defaultFormFor, defaultLine, lineFor, lineLabel, type TaxFormKey,
} from "@/lib/tax/forms";

/**
 * Year-end emails, sent by the daily job (api/cron/cleanup) to the business email in Settings, or
 * to every admin when there isn't one:
 *  - a month before the fiscal year ends: a reminder to check the books, with what still needs doing;
 *  - two days after it ends: the tax worksheet for the business's tax form plus the year's profit
 *    and loss, balance sheet and trial balance, as one PDF and a CSV of each.
 * Each goes once per company and fiscal year. A send that fails is retried by the next day's run.
 */

// ---------------------------------------------------------------------------------------------
// dates (all YYYY-MM-DD, in the company's own calendar)
// ---------------------------------------------------------------------------------------------

const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const parts = (s: string) => s.split("-").map(Number) as [number, number, number];
export const addDays = (s: string, n: number) => { const [y, m, d] = parts(s); return ymd(y, m, d + n); };

/** the same day a month earlier, or the month's last day if it's shorter: Dec 31 → Nov 30, Mar 31 → Feb 28 */
export function monthBefore(s: string): string {
  const [y, m, d] = parts(s);
  const last = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return ymd(y, m - 1, Math.min(d, last));
}

export type FiscalYear = { start: string; end: string };
/** the fiscal year that contains `date` */
export function fiscalYearOf(date: string, startMonth: number): FiscalYear {
  const [y, m] = parts(date);
  const sy = m >= startMonth ? y : y - 1;
  return { start: ymd(sy, startMonth, 1), end: ymd(sy + 1, startMonth, 0) };
}

/** when the year-end emails go out, seen from `today` */
export function yearEndSchedule(today: string, startMonth: number) {
  const current = fiscalYearOf(today, startMonth);
  const last = fiscalYearOf(addDays(current.start, -1), startMonth);
  return { current, last, reviewOn: monthBefore(current.end), packOn: addDays(current.end, 2), lastPackOn: addDays(last.end, 2) };
}

/** "Dec 31, 2026" */
export const longDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** "2026", or "Jul 1, 2025 to Jun 30, 2026" for a year that doesn't follow the calendar */
export const yearLabel = (fy: FiscalYear) => (fy.start.endsWith("-01-01") ? `the ${fy.start.slice(0, 4)} fiscal year` : `the fiscal year ${longDate(fy.start)} to ${longDate(fy.end)}`);

const money = (c: number) => (c < 0 ? "-" : "") + (Math.abs(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const plain = (c: number) => (c / 100).toFixed(2);
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// ---------------------------------------------------------------------------------------------
// the company's form, its recipients
// ---------------------------------------------------------------------------------------------

type Co = { id: string; name: string; legal_name: string | null; ein: string | null; entity_type: string | null; address: Record<string, string>;
  settings: { email?: string; tax_form?: string }; fiscal_year_start_month: number; accounting_method: Basis; timezone: string; closing_date: string | null; logo_path: string | null; created_on: string };

async function company(db: Queryable, companyId: string): Promise<Co> {
  const r = await db.query<Co>(
    `select id, name, legal_name, ein, entity_type, address, settings, fiscal_year_start_month, accounting_method, timezone, closing_date::text as closing_date, logo_path,
            (created_at at time zone timezone)::date::text as created_on
       from companies where id = $1`,
    [companyId],
  );
  if (!r.rows[0]) throw new UserError("That company no longer exists");
  return r.rows[0];
}

/** the business's tax form: its choice in Settings → Taxes, else the default for its business type */
export function taxFormOf(c: Pick<Co, "settings" | "entity_type">): { form: TaxFormKey; chosen: boolean } {
  const f = c.settings?.tax_form;
  if (f === "none" || (f && f in TAX_FORMS)) return { form: f as TaxFormKey, chosen: true };
  return { form: defaultFormFor(c.entity_type), chosen: false };
}

/** the business email from Settings → Contact details, or else every active admin's login email */
export async function yearEndRecipients(base: Queryable, companyId: string): Promise<{ to: string[]; source: "business" | "admins" }> {
  const own = (await base.query<{ email: string | null }>(`select settings->>'email' as email from companies where id = $1`, [companyId])).rows[0]?.email?.trim();
  if (own) return { to: [own], source: "business" };
  const admins = await base.query<{ email: string }>(
    `select u.email from company_members m join app_auth.users u on u.id = m.user_id
      where m.company_id = $1 and m.role = 'admin' and m.status = 'active' order by m.created_at`,
    [companyId],
  );
  return { to: [...new Set(admins.rows.map((r) => r.email))], source: "admins" };
}

// ---------------------------------------------------------------------------------------------
// the review checklist (a month before)
// ---------------------------------------------------------------------------------------------

export type CheckItem = { ok: boolean; label: string; detail: string; path: string };

export async function reviewChecklist(db: Queryable, companyId: string, fy: FiscalYear, today: string): Promise<CheckItem[]> {
  const c = await company(db, companyId);
  const one = async <T>(sql: string, params: unknown[]) => (await db.query<T>(sql, params)).rows[0];
  const [uncat, review, overdue, bills, undeposited, drafts] = await Promise.all([
    one<{ n: number; cents: string }>(
      `select count(distinct l.transaction_id)::int n, coalesce(sum(abs(l.debit_cents - l.credit_cents)), 0)::bigint cents
         from ledger_entries l join accounts a on a.id = l.account_id
        where l.company_id = $1 and a.system_role in ('uncategorized_income','uncategorized_expense','uncategorized_asset') and l.txn_date between $2 and $3`,
      [companyId, fy.start, fy.end]),
    one<{ n: number }>(`select count(*)::int n from bank_feed_txns where company_id = $1 and status = 'for_review'`, [companyId]),
    one<{ n: number; cents: string }>(
      `select count(*)::int n, coalesce(sum(balance_cents), 0)::bigint cents from transactions
        where company_id = $1 and txn_type = 'invoice' and voided_at is null and status <> 'draft' and balance_cents > 0 and due_date < $2`,
      [companyId, today]),
    one<{ n: number; cents: string }>(
      `select count(*)::int n, coalesce(sum(balance_cents), 0)::bigint cents from transactions
        where company_id = $1 and txn_type = 'bill' and voided_at is null and balance_cents > 0`, [companyId]),
    one<{ cents: string }>(
      `select coalesce(sum(l.debit_cents - l.credit_cents), 0)::bigint cents from ledger_entries l join accounts a on a.id = l.account_id
        where l.company_id = $1 and a.system_role = 'undeposited_funds'`, [companyId]),
    one<{ n: number }>(`select count(*)::int n from transactions where company_id = $1 and status = 'draft' and voided_at is null`, [companyId]),
  ]);
  const behind = (await db.query<{ name: string; last: string | null }>(
    `select a.name, max(r.statement_end_date)::text as last
       from accounts a left join reconciliations r on r.account_id = a.id and r.status = 'completed'
      where a.company_id = $1 and a.account_type in ('bank','credit_card') and a.is_active
        and exists (select 1 from ledger_entries l where l.account_id = a.id and l.txn_date between $2 and $3)
      group by a.id, a.name
     having max(r.statement_end_date) is null or max(r.statement_end_date) < $4::date
      order by a.name`,
    [companyId, fy.start, fy.end, addDays(today, -45)],
  )).rows;
  const addr = c.address ?? {};
  const missing = [!c.legal_name && "legal name", !c.ein && "EIN", !addr.line1 && "address"].filter(Boolean) as string[];
  const tf = taxFormOf(c);
  const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
  return [
    { ok: uncat.n === 0, path: "/reports/general-ledger", label: "Everything is categorized",
      detail: uncat.n ? `${n(uncat.n, "transaction is", "transactions are")} in an Uncategorized account (${money(Number(uncat.cents))}). Give each its real income or expense account.` : "Nothing is left in the Uncategorized accounts." },
    { ok: review.n === 0, path: "/banking", label: "Bank lines are reviewed",
      detail: review.n ? `${n(review.n, "bank line is", "bank lines are")} waiting for review. Add or match each one so the year's spending is all in your books.` : "No bank lines are waiting." },
    { ok: behind.length === 0, path: "/banking/reconcile", label: "Bank and card accounts are reconciled",
      detail: behind.length ? `Reconcile ${behind.map((b) => `${b.name} (${b.last ? `last through ${longDate(b.last)}` : "never reconciled"})`).join(", ")} against your statements.` : "Every bank and card account is reconciled to a recent statement." },
    { ok: overdue.n === 0, path: "/sales", label: "Overdue invoices are followed up",
      detail: overdue.n ? `${n(overdue.n, "invoice is", "invoices are")} overdue (${money(Number(overdue.cents))}). Chase them, record payments you've had, or write off what won't be paid.` : "Nothing is overdue." },
    { ok: bills.n === 0, path: "/expenses", label: "Bills are up to date",
      detail: bills.n ? `${n(bills.n, "bill is", "bills are")} unpaid (${money(Number(bills.cents))}). Check each is still owed, and record any you've paid.` : "No unpaid bills." },
    { ok: Number(undeposited.cents) === 0, path: "/sales/deposits/new", label: "Payments received are deposited",
      detail: Number(undeposited.cents) ? `${money(Number(undeposited.cents))} is in Payments to deposit. Record the deposits so your bank balance matches.` : "Nothing is waiting to be deposited." },
    { ok: drafts.n === 0, path: "/sales", label: "No drafts are left",
      detail: drafts.n ? `${n(drafts.n, "draft isn't", "drafts aren't")} in your books yet. Finish or delete each.` : "No drafts." },
    { ok: missing.length === 0, path: "/settings", label: "Company details are complete",
      detail: missing.length ? `Add your ${missing.join(", ")} in Settings. They go on the tax worksheet.` : "Legal name, EIN and address are set." },
    { ok: tf.chosen, path: "/settings/taxes", label: "Your tax form and lines are right",
      detail: tf.form === "none" ? "You chose no tax form, so the year-end email has the reports but no tax worksheet." : `${tf.chosen ? "You chose" : "We assumed"} ${TAX_FORMS[tf.form as keyof typeof TAX_FORMS].name}. Check it, and the line each account goes on, in Settings → Taxes.` },
  ];
}

// ---------------------------------------------------------------------------------------------
// the tax worksheet and the pack (two days after)
// ---------------------------------------------------------------------------------------------

export type WorksheetLine = { code: string; label: string; section: "income" | "expense"; note?: string; cents: number; accounts: { id: string; label: string; cents: number; chosen: boolean }[] };
export type Worksheet = { form: Exclude<TaxFormKey, "none">; formName: string; lines: WorksheetLine[]; incomeCents: number; expenseCents: number };

/** every P&L account's total for the year, on the form line it goes on (its own amount, not rolled up into parents) */
export async function taxWorksheet(db: Queryable, companyId: string, fy: FiscalYear, form: Exclude<TaxFormKey, "none">, basis: Basis, mileage?: MileageSummary | null): Promise<Worksheet> {
  const pl = await profitAndLoss(db, companyId, fy.start, fy.end, basis);
  const own = new Map<string, number>();
  for (const r of pl.rows) if (r.kind === "account" && r.accountId && r.ownCents) own.set(r.accountId, r.ownCents);
  const accts = (await db.query<{ id: string; name: string; number: string | null; account_type: string; detail_type: string; tax_line: string | null }>(
    `select id, name, number, account_type, detail_type, tax_line from accounts where company_id = $1 and account_type = any($2)`,
    [companyId, [...TAX_ACCOUNT_TYPES]],
  )).rows;
  const f = TAX_FORMS[form];
  const lines = new Map<string, WorksheetLine>([...f.lines, NOT_ON_FORM].map((l) => [l.code, { ...l, cents: 0, accounts: [] }]));
  for (const a of accts) {
    const natural = own.get(a.id); // income: credit positive; costs and expenses: debit positive
    if (!natural) continue;
    const code = lineFor(form, a) ?? f.other;
    const line = lines.get(code)!;
    // each line shows its amount the way the form asks for it: income lines what was earned,
    // returns, cost of goods sold and expense lines what was given back or spent
    const isIncome = a.account_type === "income" || a.account_type === "other_income";
    const adds = line.section === "income" && !reducesIncome(form, code);
    const cents = adds === isIncome ? natural : -natural;
    line.accounts.push({ id: a.id, label: a.number ? `${a.number} ${a.name}` : a.name, cents, chosen: a.tax_line?.startsWith(`${form}:`) ?? false });
    line.cents += cents;
  }
  if (mileage?.cents) {
    // the mileage line from the P&L layout: standard mileage goes on the car and truck line
    const line = lines.get(f.map.car_truck ?? f.other)!;
    line.accounts.push({ id: "mileage", label: `Standard mileage: ${mileage.used.length > 1 ? ratesText(mileage) : `${milesText(mileage.miles)} at ${ratesText(mileage)}`}`, cents: mileage.cents, chosen: true });
    line.cents += mileage.cents;
    line.note = [line.note, "Standard mileage comes from the mileage log. You can't also deduct actual costs (fuel, repairs) for the same vehicle; your tax preparer picks one method."].filter(Boolean).join(" ");
  }
  const used = [...lines.values()].filter((l) => l.accounts.length);
  for (const l of used) l.accounts.sort((x, y) => x.label.localeCompare(y.label));
  const incomeCents = used.filter((l) => l.section === "income").reduce((s, l) => s + (reducesIncome(form, l.code) ? -l.cents : l.cents), 0);
  const expenseCents = used.filter((l) => l.section === "expense" && l.code !== NOT_ON_FORM.code).reduce((s, l) => s + l.cents, 0);
  return { form, formName: f.name, lines: used, incomeCents, expenseCents };
}

/** income-side lines subtracted from income: returns and cost of goods sold, where the form has its own line for them */
function reducesIncome(form: Exclude<TaxFormKey, "none">, code: string): boolean {
  const m = TAX_FORMS[form].map;
  return code !== m.gross_receipts && (code === m.returns || code === m.cogs);
}

type Pack = { pdf: Uint8Array; csvs: { name: string; content: string }[]; netIncome: number; worksheet: Worksheet | null; form: TaxFormKey };

/** the worksheet and the year's statements, as one PDF and a CSV each */
export async function yearEndPack(db: Queryable, companyId: string, fy: FiscalYear): Promise<Pack> {
  const c = await company(db, companyId);
  const { form } = taxFormOf(c);
  const basis: Basis = c.accounting_method === "cash" ? "cash" : "accrual";
  // the company's own profit and loss layout, and its mileage line on the worksheet too
  const layout = await getPlLayout(db, companyId);
  const [custom, miles] = await Promise.all([
    plCustomFor(db, companyId, fy.start, fy.end, layout),
    layout.mileage ? mileageSummary(db, companyId, fy.start, fy.end) : null,
  ]);
  const [ws, pl, bs, tb, logo] = await Promise.all([
    form === "none" ? null : taxWorksheet(db, companyId, fy, form, basis, miles),
    profitAndLoss(db, companyId, fy.start, fy.end, basis, custom),
    balanceSheet(db, companyId, fy.end, c.fiscal_year_start_month),
    trialBalance(db, companyId, fy.end, c.fiscal_year_start_month),
    loadLogo(c.logo_path),
  ]);
  const period = `${longDate(fy.start)} to ${longDate(fy.end)}`;
  const basisText = basis === "cash" ? "Cash basis" : "Accrual basis";
  const statement = (rows: ReportRow[]): PdfRow[] => rows.map((r) =>
    r.kind === "header" ? { cells: [r.label, ""], bold: true, indent: r.depth }
      : r.kind === "total" ? { cells: [r.label, money(r.cents)], bold: true, indent: r.depth, rule: true }
        : { cells: [r.label, money(r.cents)], indent: r.depth });
  const tables: PdfTable[] = [];
  const csvs: Pack["csvs"] = [];
  const who = [c.legal_name || c.name, c.ein ? `EIN ${c.ein}` : null].filter(Boolean).join(" · ");

  if (ws) {
    const rows: PdfRow[] = [];
    for (const l of ws.lines) {
      rows.push({ cells: [l.label, "", money(l.cents)], bold: true, rule: true });
      for (const a of l.accounts) rows.push({ cells: ["", `${a.label}${a.chosen ? "" : " *"}`, money(a.cents)], muted: true });
    }
    rows.push({ cells: ["Income after returns and cost of goods sold", "", money(ws.incomeCents)], bold: true, rule: true });
    rows.push({ cells: ["Deductions (expense lines)", "", money(ws.expenseCents)], bold: true });
    rows.push({ cells: ["Income less deductions", "", money(ws.incomeCents - ws.expenseCents)], bold: true });
    tables.push({
      title: `Tax worksheet: ${ws.formName}`,
      subtitle: `${who} · ${period} · ${basisText}`,
      columns: [{ label: "Form line", width: 5 }, { label: "Account", width: 4 }, { label: "Amount", width: 2, right: true }],
      rows,
      notes: [
        `Line numbers follow the ${FORMS_YEAR} ${ws.formName}. Check them against the form for the year you're filing.`,
        "This is a worksheet for you and your tax preparer, not a tax return. It shows what your books say; it doesn't apply tax rules such as depreciation schedules, the meals limit or home-office rules.",
        "* placed on this line automatically from the account's type and name. Change any of them in Settings > Taxes.",
        ...ws.lines.filter((l) => l.note).map((l) => `${l.label}: ${l.note}`),
      ],
    });
    csvs.push({ name: "tax-worksheet.csv", content: csvOf([
      [`Tax worksheet: ${ws.formName} (${FORMS_YEAR} line numbers)`], [`${who} · ${period} · ${basisText}`], [],
      ["Line", "Line description", "Account", "Amount", "Line chosen by"],
      ...ws.lines.flatMap((l) => l.accounts.map((a) => [l.code === NOT_ON_FORM.code ? "" : l.code, lineLabel(ws.form, l.code), a.label, plain(a.cents), a.chosen ? "You" : "Automatic"])),
      [], ["", "Income after returns and cost of goods sold", "", plain(ws.incomeCents)], ["", "Deductions", "", plain(ws.expenseCents)], ["", "Income less deductions", "", plain(ws.incomeCents - ws.expenseCents)],
    ]) });
  }
  tables.push({ title: pl.title, subtitle: `${period} · ${basisText}`, columns: [{ label: "Account", width: 4 }, { label: "Amount", width: 1, right: true }], rows: statement(pl.rows), notes: pl.notes });
  tables.push({ title: "Balance sheet", subtitle: `As of ${longDate(fy.end)} · Accrual basis`, columns: [{ label: "Account", width: 4 }, { label: "Amount", width: 1, right: true }], rows: statement(bs.rows) });
  tables.push({
    title: "Trial balance", subtitle: `As of ${longDate(fy.end)}`,
    columns: [{ label: "Account", width: 4 }, { label: "Debit", width: 1, right: true }, { label: "Credit", width: 1, right: true }],
    rows: [...tb.rows.map((r) => ({ cells: [r.label, r.debit_cents ? money(r.debit_cents) : "", r.credit_cents ? money(r.credit_cents) : ""] })),
      { cells: ["Total", money(tb.debit_cents), money(tb.credit_cents)], bold: true, rule: true }],
  });
  const statementCsv = (title: string, sub: string, rows: ReportRow[], notes?: string[]) =>
    csvOf([[title], [sub], [], ["Account", "Amount"], ...rows.map((r) => [`${"  ".repeat(r.depth)}${r.label}`, r.kind === "header" ? "" : plain(r.cents)]),
      ...(notes?.length ? [[], ...notes.map((n) => [n])] : [])]);
  csvs.push({ name: "profit-and-loss.csv", content: statementCsv(pl.title, `${period} · ${basisText}`, pl.rows, pl.notes) });
  csvs.push({ name: "balance-sheet.csv", content: statementCsv("Balance sheet", `As of ${longDate(fy.end)}`, bs.rows) });
  csvs.push({ name: "trial-balance.csv", content: csvOf([["Trial balance"], [`As of ${longDate(fy.end)}`], [], ["Account", "Debit", "Credit"],
    ...tb.rows.map((r) => [r.label, r.debit_cents ? plain(r.debit_cents) : "", r.credit_cents ? plain(r.credit_cents) : ""]), ["Total", plain(tb.debit_cents), plain(tb.credit_cents)]]) });

  const pdf = await renderPackPdf({
    title: `Year-end pack for ${yearLabel(fy)}`,
    company: c.name,
    logo,
    intro: [
      `${period}. Made by ${APP_NAME} from your books on ${longDate(companyToday(c))}.`,
      ws ? `Inside: the tax worksheet for ${ws.formName}, then the profit and loss, balance sheet and trial balance. The same numbers are attached as spreadsheets (CSV).` : "Inside: the profit and loss, balance sheet and trial balance. No tax form is chosen in Settings > Taxes, so there's no tax worksheet.",
      `Net income for the year: ${money(pl.netIncome)}.`,
      "If you change anything dated in this year after today, these numbers change too. Your accountant can always get fresh copies from Reports.",
    ],
    tables,
  });
  return { pdf, csvs, netIncome: pl.netIncome, worksheet: ws, form };
}

// ---------------------------------------------------------------------------------------------
// sending
// ---------------------------------------------------------------------------------------------

export type YearEndKind = "review" | "pack";
export type SendResult = { status: "sent"; to: string[]; failed: string[] } | { status: "already_sent" } | { status: "no_recipient" } | { status: "failed"; error: string };

/**
 * Sends one year-end email. `manual` (Settings → Taxes → Send now) always sends; the daily run's
 * sends are once per company, kind and fiscal year: the key is claimed before sending, and freed
 * again if nothing could be delivered so the next day's run tries again.
 */
export async function sendYearEnd(
  db: Queryable,
  companyId: string,
  kind: YearEndKind,
  fy: FiscalYear,
  opts: { manual?: boolean; today?: string; transport?: Transport; backoffMs?: number[] } = {},
): Promise<SendResult> {
  const c = await company(db, companyId);
  const { to } = await yearEndRecipients(db, companyId);
  if (!to.length) return { status: "no_recipient" };
  const today = opts.today ?? companyToday(c);
  const key = `year-end:${kind}:${companyId}:${fy.end}${opts.manual ? `:manual:${Date.now()}` : ""}`;
  const msg = kind === "review" ? await reviewEmail(db, c, fy, today) : await packEmail(db, c, fy);
  const claimed = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, $2, $3, $4, $5)
     on conflict (idempotency_key) do nothing returning id`,
    [companyId, kind === "review" ? "year_end_review" : "year_end_pack", to, msg.subject, key],
  );
  if (!claimed.rows[0]) return { status: "already_sent" };
  const id = claimed.rows[0].id;

  const transport = opts.transport ?? getTransport();
  const backoff = opts.backoffMs ?? [250, 1000];
  const delivered: string[] = [], failed: string[] = [];
  let providerId = "", last = "";
  for (const addr of to) {
    let ok = false;
    for (let attempt = 1; attempt <= backoff.length + 1 && !ok; attempt++) {
      try {
        const r = await transport.send({ to: addr, subject: msg.subject, text: msg.text, html: msg.html, tag: `year_end_${kind}`, attachments: msg.attachments });
        providerId ||= r.id;
        ok = true;
      } catch (e) {
        last = String((e as Error).message ?? e).slice(0, 400);
        if (attempt <= backoff.length) await new Promise((res) => setTimeout(res, backoff[attempt - 1]));
      }
    }
    (ok ? delivered : failed).push(addr);
  }
  if (!delivered.length) {
    // free the key, so tomorrow's run tries again; the failed row stays as the record
    await db.query(`update email_messages set status = 'failed', error = $2, idempotency_key = idempotency_key || ':failed:' || extract(epoch from now())::text where id = $1`, [id, last]);
    return { status: "failed", error: last };
  }
  await db.query(
    `update email_messages set status = 'sent', sent_at = now(), provider_message_id = $2, error = $3 where id = $1`,
    [id, providerId || null, failed.length ? `Not delivered to ${failed.join(", ")}: ${last}` : null],
  );
  return { status: "sent", to: delivered, failed };
}

type Email = { subject: string; text: string; html: string; attachments: Attachment[] };

/** these come from the app to the business itself, so plain: no logo, no "via" name */
const wrapHtml = (body: string) =>
  `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink};max-width:640px">${body}</div>`;

async function reviewEmail(db: Queryable, c: Co, fy: FiscalYear, today: string): Promise<Email> {
  const items = await reviewChecklist(db, c.id, fy, today);
  const todo = items.filter((i) => !i.ok);
  const url = appUrl();
  const packOn = longDate(addDays(fy.end, 2));
  const subject = `${c.name}: your fiscal year ends ${longDate(fy.end)}. Time to check your books`;
  const intro = `Your fiscal year ends on ${longDate(fy.end)}. This month is the time to check that every transaction is in your books and in the right place, and that your company details are right, so the tax worksheet we send on ${packOn} is ready for your tax preparer.`;
  const text = [
    intro,
    todo.length ? `What still needs doing:\n${todo.map((i) => `- ${i.label}: ${i.detail} ${url}${i.path}`).join("\n")}` : "Everything we can check looks done. Have a last look over the profit and loss for the year.",
    items.some((i) => i.ok) ? `Already done:\n${items.filter((i) => i.ok).map((i) => `- ${i.label}`).join("\n")}` : "",
    `Profit and loss for the year so far: ${url}/reports/profit-and-loss?preset=custom&from=${fy.start}&to=${fy.end}`,
    `${APP_NAME}`,
  ].filter(Boolean).join("\n\n");
  const li = (i: CheckItem) => `<li style="margin:0 0 10px"><strong>${escapeHtml(i.label)}</strong><br>${escapeHtml(i.detail)}${i.ok ? "" : ` <a href="${url}${i.path}" style="color:${BRAND_COLORS.accent}">Open</a>`}</li>`;
  const html = wrapHtml(
    `<p>${escapeHtml(intro)}</p>`
    + (todo.length ? `<p><strong>What still needs doing</strong></p><ul style="padding-left:20px">${todo.map(li).join("")}</ul>` : `<p>Everything we can check looks done. Have a last look over the profit and loss for the year.</p>`)
    + (items.some((i) => i.ok) ? `<p style="color:${BRAND_COLORS.muted}"><strong>Already done:</strong> ${items.filter((i) => i.ok).map((i) => escapeHtml(i.label)).join(" · ")}</p>` : "")
    + `<p><a href="${url}/reports/profit-and-loss?preset=custom&amp;from=${fy.start}&amp;to=${fy.end}" style="color:${BRAND_COLORS.accent}">See the year's profit and loss</a></p>`
    + `<p style="color:${BRAND_COLORS.muted}">${APP_NAME} sends this a month before your fiscal year ends. Change who gets it in Settings → Contact details.</p>`,
  );
  return { subject, text, html, attachments: [] };
}

async function packEmail(db: Queryable, c: Co, fy: FiscalYear): Promise<Email> {
  const p = await yearEndPack(db, c.id, fy);
  const url = appUrl();
  const label = yearLabel(fy);
  const subject = `${c.name}: tax worksheet and year-end reports for ${label.replace(/^the /, "")}`;
  const ws = p.worksheet;
  const lines = [
    `Here are your year-end numbers for ${label} (${longDate(fy.start)} to ${longDate(fy.end)}), ready to hand to your tax preparer.`,
    ws ? `The tax worksheet follows ${ws.formName}: income after returns and cost of goods sold ${money(ws.incomeCents)}, deductions ${money(ws.expenseCents)}.` : "No tax form is chosen in Settings → Taxes, so there's no tax worksheet, only the reports.",
    `Net income for the year: ${money(p.netIncome)}.`,
    `Attached: one PDF with ${ws ? "the tax worksheet, " : ""}the profit and loss, balance sheet and trial balance, and the same numbers as spreadsheets (CSV).`,
    "It's a worksheet from your books, not a tax return. If you change anything dated in the year after today, get fresh copies from Settings → Taxes.",
  ];
  const text = [...lines, `${url}/settings/taxes`, APP_NAME].join("\n\n");
  const html = wrapHtml(lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")
    + `<p><a href="${url}/settings/taxes" style="color:${BRAND_COLORS.accent}">Tax settings and fresh copies</a></p>`);
  const stem = `year-end-${fy.end.slice(0, 4)}`;
  return {
    subject, text, html,
    attachments: [
      { name: `${stem}.pdf`, contentType: "application/pdf", content: p.pdf },
      ...p.csvs.map((x) => ({ name: `${stem}-${x.name}`, contentType: "text/csv", content: new TextEncoder().encode(x.content) })),
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// the daily run
// ---------------------------------------------------------------------------------------------

/** emails that are due today, for every company; each company's errors are its own */
export async function runYearEnd(base: Queryable, opts: { now?: Date; transport?: Transport } = {}): Promise<{ reviews: number; packs: number; failures: number }> {
  const companies = (await base.query<{ id: string; timezone: string; fiscal_year_start_month: number; created_on: string }>(
    `select id, timezone, fiscal_year_start_month, (created_at at time zone timezone)::date::text as created_on from companies`,
  )).rows;
  let reviews = 0, packs = 0, failures = 0;
  for (const c of companies) {
    const today = companyToday(c, opts.now);
    const s = yearEndSchedule(today, c.fiscal_year_start_month);
    const due: [YearEndKind, FiscalYear][] = [];
    // a month before the year ends, up to its last day (a missed day is caught the next)
    if (today >= s.reviewOn && today <= s.current.end && c.created_on < s.reviewOn) due.push(["review", s.current]);
    // from two days after the year ended, for four weeks; not for books started after that year
    if (today >= s.lastPackOn && today <= addDays(s.last.end, 30) && c.created_on <= s.last.end) due.push(["pack", s.last]);
    for (const [kind, fy] of due) {
      try {
        const r = await sendYearEnd(base, c.id, kind, fy, { today, transport: opts.transport });
        if (r.status === "sent" && kind === "review") reviews++;
        if (r.status === "sent" && kind === "pack") packs++;
        if (r.status === "failed") { failures++; console.error(`year-end ${kind} for ${c.id} not sent: ${r.error}`); }
      } catch (e) {
        failures++;
        console.error(`year-end ${kind} for ${c.id} failed: ${(e as Error).message}`);
      }
    }
  }
  return { reviews, packs, failures };
}

// ---------------------------------------------------------------------------------------------
// Settings → Taxes
// ---------------------------------------------------------------------------------------------

export async function setTaxForm(db: Queryable, companyId: string, form: string): Promise<void> {
  if (form !== "none" && !(form in TAX_FORMS)) throw new UserError("Choose a tax form", "form");
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('tax_form', $2::text) where id = $1 returning id`, [companyId, form]);
  if (!r.rows.length) throw new UserError("Only an admin can change the tax form");
}

/** the line an account goes on for a form; null puts it back to automatic */
export async function setAccountTaxLine(db: Queryable, companyId: string, accountId: string, form: string, code: string | null): Promise<void> {
  if (!(form in TAX_FORMS)) throw new UserError("Choose a tax form first");
  const f = TAX_FORMS[form as keyof typeof TAX_FORMS];
  if (code !== null && code !== NOT_ON_FORM.code && !f.lines.some((l) => l.code === code)) throw new UserError("That line isn't on the form");
  const r = await db.query(
    `update accounts set tax_line = $4 where id = $1 and company_id = $2 and account_type = any($3) returning id`,
    [accountId, companyId, [...TAX_ACCOUNT_TYPES], code === null ? null : `${form}:${code}`],
  );
  if (!r.rows.length) throw new UserError("That account isn't one that goes on the tax form");
}

export type TaxAccountRow = { id: string; label: string; account_type: string; line: string | null; auto: string | null; chosen: boolean };

/** everything the Taxes page shows */
export async function taxOverview(db: Queryable, base: Queryable, companyId: string) {
  const c = await company(db, companyId);
  const tf = taxFormOf(c);
  const today = companyToday(c);
  const s = yearEndSchedule(today, c.fiscal_year_start_month);
  const accts = (await db.query<{ id: string; name: string; number: string | null; account_type: string; detail_type: string; tax_line: string | null; is_active: boolean }>(
    `select id, name, number, account_type, detail_type, tax_line, is_active from accounts
      where company_id = $1 and account_type = any($2) and (is_active or tax_line is not null) order by array_position($2, account_type), coalesce(number, ''), name`,
    [companyId, [...TAX_ACCOUNT_TYPES]],
  )).rows;
  const form = tf.form === "none" ? null : tf.form;
  const accounts: TaxAccountRow[] = accts.map((a) => ({
    id: a.id, label: a.number ? `${a.number} ${a.name}` : a.name, account_type: a.account_type,
    line: form ? lineFor(form, a) : null, auto: form ? defaultLine(form, a) : null, chosen: !!form && (a.tax_line?.startsWith(`${form}:`) ?? false),
  }));
  const sent = (await db.query<{ kind: string; status: string; sent_at: string | null; to_emails: string[] }>(
    `select kind, status, (sent_at at time zone $2)::date::text as sent_at, to_emails from email_messages
      where company_id = $1 and kind in ('year_end_review','year_end_pack') order by created_at desc limit 6`,
    [companyId, c.timezone],
  )).rows;
  return {
    form: tf.form, chosen: tf.chosen, defaultForm: defaultFormFor(c.entity_type), entityType: c.entity_type,
    schedule: s, today, recipients: await yearEndRecipients(base, companyId), accounts, sent,
    companyName: c.name,
  };
}
