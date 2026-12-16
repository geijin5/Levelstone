import "server-only";
import { z } from "zod";
import { userDb, type BaseDb, type Db, type Queryable } from "@/lib/db/core";
import { appUrl } from "@/lib/auth/session";
import type { Transport } from "@/lib/email/transport";
import { companyToday } from "./company";
import { UserError } from "./lists";
import { createInvoice } from "./transactions";
import { createBill, createExpense } from "./purchases";
import { sendInvoice } from "./documents";

/**
 * Recurring transactions. A template is made from an invoice, expense or bill you already have
 * ("Make recurring"): its customer or vendor, lines and notes, without the dates or number. The
 * daily job makes the next one on each scheduled date (every N weeks, months or years), dated
 * that day, runs it as the person who set it up, and for an invoice can email it to the
 * customer. A template stops after its end date or number of times.
 */
export const RECURRING_TYPES = ["invoice", "expense", "bill"] as const;
export type RecurringType = (typeof RECURRING_TYPES)[number];
export type Unit = "week" | "month" | "year";

type InvoiceTemplate = {
  customerId: string; termsId: string | null; customerMemo: string | null; privateNote: string | null; dueDays: number; lines: { itemId: string | null; description: string | null; qty: string; rateCents: string; taxable?: boolean }[];
  /** below the lines, as on the invoice it was made from (templates saved before these existed have none) */
  discountPercent?: string | null; discountCents?: number | null; shippingCents?: number | null;
  /** the sales tax rate it repeats with (null: none); left out, the customer's usual rate */
  taxCodeId?: string | null;
};
type PurchaseTemplateLine = { kind: "category" | "item"; accountId: string | null; itemId: string | null; description: string | null; amountCents: number; qty: string | null; rateCents: string | null };
type ExpenseTemplate = { payeeId: string | null; paymentAccountId: string; paymentMethodId: string | null; privateNote: string | null; lines: PurchaseTemplateLine[] };
type BillTemplate = { vendorId: string; termsId: string | null; privateNote: string | null; dueDays: number; lines: PurchaseTemplateLine[] };
export type Template = InvoiceTemplate | ExpenseTemplate | BillTemplate;

const addDaysIso = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12

/** the date after `from`: every `every` weeks, months (on `dayOfMonth`, 31 = the last day) or years */
export function nextDate(from: string, unit: Unit, every: number, dayOfMonth: number | null): string {
  if (unit === "week") return addDaysIso(from, 7 * every);
  const [y, m, d] = from.split("-").map(Number);
  const months = unit === "year" ? 12 * every : every;
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const want = dayOfMonth ?? d;
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(want, lastDay(ny, nm))).padStart(2, "0")}`;
}

export function scheduleText(unit: Unit, every: number, dayOfMonth: number | null): string {
  const n = every === 1 ? "" : `${every} `;
  if (unit === "week") return every === 1 ? "Every week" : `Every ${n}weeks`;
  if (unit === "year") return every === 1 ? "Every year" : `Every ${n}years`;
  const on = dayOfMonth == null ? "" : dayOfMonth >= 31 ? ", on the last day" : `, on the ${ordinal(dayOfMonth)}`;
  return (every === 1 ? "Every month" : `Every ${n}months`) + on;
}
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** an invoice, expense or bill as a template: who, the lines and notes, without dates or number */
export async function templateFromTransaction(db: Queryable, companyId: string, txnId: string): Promise<{ type: RecurringType; template: Template; label: string; txnDate: string }> {
  const t = (await db.query<{ txn_type: string; txn_date: string; due_date: string | null; contact_id: string | null; account_id: string | null; terms_id: string | null; payment_method_id: string | null; customer_memo: string | null; private_note: string | null; voided: boolean; contact: string | null; discount_cents: string; discount_percent: string | null; shipping: string | null; tax_code_id: string | null }>(
    `select t.txn_type, t.tax_code_id, t.txn_date::text as txn_date, t.due_date::text as due_date, t.contact_id, t.account_id, t.terms_id, t.payment_method_id, t.customer_memo, t.private_note,
            t.discount_cents, t.discount_percent::text as discount_percent, t.details->>'shipping_cents' as shipping,
            t.voided_at is not null as voided, c.display_name as contact
       from transactions t left join contacts c on c.id = t.contact_id where t.id = $1 and t.company_id = $2`,
    [txnId, companyId],
  )).rows[0];
  if (!t) throw new UserError("That transaction no longer exists");
  if (t.voided) throw new UserError("A void transaction can't be repeated");
  const type: RecurringType | null = t.txn_type === "invoice" ? "invoice" : t.txn_type === "bill" ? "bill" : ["expense", "check", "cc_charge"].includes(t.txn_type) ? "expense" : null;
  if (!type) throw new UserError("Only invoices, expenses and bills can repeat");
  const lines = (await db.query<{ line_kind: string; item_id: string | null; account_id: string | null; description: string | null; qty: string | null; rate_cents: string | null; amount_cents: string; taxable: boolean }>(
    `select line_kind, item_id, account_id, description, qty::text as qty, rate_cents::text as rate_cents, amount_cents, taxable from transaction_lines
      where transaction_id = $1 and company_id = $2 and line_kind in ('item','category') order by line_no`,
    [txnId, companyId],
  )).rows;
  const dueDays = t.due_date ? Math.max(0, daysBetween(t.txn_date, t.due_date)) : 0;
  const purchaseLines = (): PurchaseTemplateLine[] => lines.map((l) => ({
    kind: l.line_kind === "item" ? "item" : "category", accountId: l.line_kind === "category" ? l.account_id : null, itemId: l.item_id,
    description: l.description, amountCents: Number(l.amount_cents), qty: l.line_kind === "item" ? l.qty : null, rateCents: l.line_kind === "item" ? l.rate_cents : null,
  }));
  const who = t.contact ?? "";
  if (type === "invoice") {
    return { type, txnDate: t.txn_date, label: `${who} invoice`.trim(), template: {
      customerId: t.contact_id!, termsId: t.terms_id, customerMemo: t.customer_memo, privateNote: t.private_note, dueDays,
      lines: lines.map((l) => ({ itemId: l.item_id, description: l.description, qty: l.qty ?? "1", rateCents: l.rate_cents ?? String(l.amount_cents), taxable: l.taxable })),
      discountPercent: t.discount_percent, discountCents: t.discount_percent ? null : Number(t.discount_cents) || null, shippingCents: t.shipping ? Number(t.shipping) : null,
      taxCodeId: t.tax_code_id,
    } };
  }
  if (type === "bill") return { type, txnDate: t.txn_date, label: `${who} bill`.trim(), template: { vendorId: t.contact_id!, termsId: t.terms_id, privateNote: t.private_note, dueDays, lines: purchaseLines() } };
  return { type, txnDate: t.txn_date, label: `${who || "Expense"}${who ? " expense" : ""}`, template: { payeeId: t.contact_id, paymentAccountId: t.account_id!, paymentMethodId: t.payment_method_id, privateNote: t.private_note, lines: purchaseLines() } };
}

export const scheduleInput = z.object({
  name: z.string().trim().min(1, "Give it a name").max(100, "Keep the name under 100 characters"),
  unit: z.enum(["week", "month", "year"]),
  every: z.coerce.number().int().min(1, "At least 1").max(52, "At most 52"),
  dayOfMonth: z.coerce.number().int().min(1).max(31).nullable().optional().transform((v) => v ?? null),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the first date"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().transform((v) => v || null),
  maxOccurrences: z.coerce.number().int().min(1, "At least 1 time").max(1000).nullable().optional().transform((v) => v ?? null),
  autoSend: z.boolean().optional().default(false),
});
export type ScheduleInput = z.input<typeof scheduleInput>;

function checkSchedule(s: z.output<typeof scheduleInput>, today: string) {
  if (s.startDate < today) throw new UserError("The first date can't be in the past. Make today's one by hand and start from the next.", "startDate");
  if (s.endDate && s.endDate < s.startDate) throw new UserError("The end date is before the first date", "endDate");
}

/** "Make recurring": a template from a transaction, first run on startDate */
export async function createRecurring(db: Queryable, companyId: string, userId: string, sourceId: string, raw: ScheduleInput, today: string): Promise<string> {
  const s = scheduleInput.parse(raw);
  checkSchedule(s, today);
  const src = await templateFromTransaction(db, companyId, sourceId);
  const r = await db.query<{ id: string }>(
    `insert into recurring_templates (company_id, name, txn_type, kind, template, interval_unit, interval_every, day_of_month, start_date, end_date, max_occurrences, next_run_on, auto_send, created_by)
     values ($1,$2,$3,'scheduled',$4::jsonb,$5,$6,$7,$8,$9,$10,$8,$11,$12)
     on conflict (company_id, name) do nothing returning id`,
    [companyId, s.name, src.type, JSON.stringify(src.template), s.unit, s.every, s.unit === "month" ? s.dayOfMonth : null, s.startDate, s.endDate, s.maxOccurrences, src.type === "invoice" && s.autoSend, userId],
  );
  if (!r.rows.length) throw new UserError("You already have a recurring transaction with that name", "name");
  return r.rows[0].id;
}

/** change the schedule or name; the template's lines stay */
export async function updateRecurring(db: Queryable, companyId: string, id: string, raw: ScheduleInput, today: string): Promise<void> {
  const s = scheduleInput.parse(raw);
  checkSchedule(s, today);
  try {
    const r = await db.query(
      `update recurring_templates set name = $3, interval_unit = $4, interval_every = $5, day_of_month = $6, start_date = $7, end_date = $8, max_occurrences = $9,
              next_run_on = $7, auto_send = (txn_type = 'invoice' and $10), last_error = null, updated_at = now()
        where id = $1 and company_id = $2 returning id`,
      [id, companyId, s.name, s.unit, s.every, s.unit === "month" ? s.dayOfMonth : null, s.startDate, s.endDate, s.maxOccurrences, s.autoSend],
    );
    if (!r.rows.length) throw new UserError("That recurring transaction no longer exists");
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new UserError("You already have a recurring transaction with that name", "name");
    throw e;
  }
}

export async function setRecurringActive(db: Queryable, companyId: string, id: string, active: boolean, today: string): Promise<void> {
  // resuming: the next date moves forward past anything missed while paused
  const t = (await db.query<{ next_run_on: string | null; interval_unit: Unit; interval_every: number; day_of_month: number | null }>(
    `select next_run_on::text as next_run_on, interval_unit, interval_every, day_of_month from recurring_templates where id = $1 and company_id = $2`, [id, companyId],
  )).rows[0];
  if (!t) throw new UserError("That recurring transaction no longer exists");
  let next = t.next_run_on;
  if (active && next) for (let n = 0; next < today && n < 1000; n++) next = nextDate(next, t.interval_unit, t.interval_every, t.day_of_month);
  await db.query(`update recurring_templates set is_active = $3, next_run_on = $4, last_error = null, updated_at = now() where id = $1 and company_id = $2`, [id, companyId, active, next]);
}

export async function deleteRecurring(db: Queryable, companyId: string, id: string): Promise<void> {
  const r = await db.query(`delete from recurring_templates where id = $1 and company_id = $2 returning id`, [id, companyId]);
  if (!r.rows.length) throw new UserError("That recurring transaction no longer exists");
}

export type RecurringRow = {
  id: string; name: string; txn_type: RecurringType; interval_unit: Unit; interval_every: number; day_of_month: number | null; start_date: string; end_date: string | null;
  max_occurrences: number | null; occurrences: number; next_run_on: string | null; auto_send: boolean; is_active: boolean; last_error: string | null; last_made: string | null; last_made_id: string | null;
  who: string | null; amount_cents: number;
};

export async function listRecurring(db: Queryable, companyId: string): Promise<RecurringRow[]> {
  return (await db.query<RecurringRow & { amount_cents: string }>(
    `select r.id, r.name, r.txn_type, r.interval_unit, r.interval_every, r.day_of_month, r.start_date::text as start_date, r.end_date::text as end_date,
            r.max_occurrences, r.occurrences, r.next_run_on::text as next_run_on, r.auto_send, r.is_active, r.last_error,
            last.txn_date::text as last_made, last.id as last_made_id,
            c.display_name as who,
            coalesce((select sum(coalesce((l->>'amountCents')::numeric, (l->>'qty')::numeric * (l->>'rateCents')::numeric)) from jsonb_array_elements(r.template->'lines') l), 0)::bigint as amount_cents
       from recurring_templates r
       left join contacts c on c.id = coalesce(r.template->>'customerId', r.template->>'vendorId', r.template->>'payeeId')::uuid
       left join lateral (select t.id, t.txn_date from transactions t where t.recurring_template_id = r.id order by t.txn_date desc, t.created_at desc limit 1) last on true
      where r.company_id = $1 and r.kind = 'scheduled'
      order by r.is_active desc, r.next_run_on nulls last, r.name`,
    [companyId],
  )).rows.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) }));
}

export async function getRecurring(db: Queryable, companyId: string, id: string): Promise<RecurringRow | null> {
  return (await listRecurring(db, companyId)).find((r) => r.id === id) ?? null;
}

/** makes one transaction from a template, dated `date`, as `db`'s user */
async function makeOne(db: Db, companyId: string, type: RecurringType, tpl: Template, date: string, templateId: string): Promise<string> {
  let id: string;
  if (type === "invoice") {
    const t = tpl as InvoiceTemplate;
    id = await createInvoice(db, companyId, { customerId: t.customerId, txnDate: date, dueDate: addDaysIso(date, t.dueDays), termsId: t.termsId, customerMemo: t.customerMemo, privateNote: t.privateNote, lines: t.lines,
      discountPercent: t.discountPercent ?? null, discountCents: t.discountCents ?? null, shippingCents: t.shippingCents ?? null, taxCodeId: t.taxCodeId });
  } else if (type === "bill") {
    const t = tpl as BillTemplate;
    id = await createBill(db, companyId, { vendorId: t.vendorId, txnDate: date, dueDate: addDaysIso(date, t.dueDays), termsId: t.termsId, privateNote: t.privateNote, lines: t.lines });
  } else {
    const t = tpl as ExpenseTemplate;
    id = await createExpense(db, companyId, { payeeId: t.payeeId, paymentAccountId: t.paymentAccountId, txnDate: date, paymentMethodId: t.paymentMethodId, privateNote: t.privateNote, lines: t.lines });
  }
  await db.query(`update transactions set recurring_template_id = $3 where id = $1 and company_id = $2`, [id, companyId, templateId]);
  return id;
}

/** the daily run: every active template whose date has come, catching up missed dates (up to 12 a run) */
export async function runRecurring(base: BaseDb, opts: { now?: Date; transport?: Transport; backoffMs?: number[] } = {}): Promise<{ made: number; sent: number; failures: number }> {
  const due = (await base.query<{ id: string; company_id: string; timezone: string; txn_type: RecurringType; template: Template; interval_unit: Unit; interval_every: number; day_of_month: number | null;
    next_run_on: string; end_date: string | null; max_occurrences: number | null; occurrences: number; auto_send: boolean; created_by: string | null; admin: string | null }>(
    `select r.id, r.company_id, co.timezone, r.txn_type, r.template, r.interval_unit, r.interval_every, r.day_of_month, r.next_run_on::text as next_run_on,
            r.end_date::text as end_date, r.max_occurrences, r.occurrences, r.auto_send,
            (select m.user_id from company_members m where m.company_id = r.company_id and m.user_id = r.created_by and m.role in ('admin','standard','accountant')) as created_by,
            (select m.user_id from company_members m where m.company_id = r.company_id and m.role = 'admin' order by m.created_at limit 1) as admin
       from recurring_templates r join companies co on co.id = r.company_id
      where r.is_active and r.kind = 'scheduled' and r.next_run_on is not null and r.next_run_on <= ($1::timestamptz at time zone co.timezone)::date`,
    [(opts.now ?? new Date()).toISOString()],
  )).rows;
  let made = 0, sent = 0, failures = 0;
  for (const r of due) {
    const today = companyToday(r, opts.now);
    const runAs = r.created_by ?? r.admin;
    if (!runAs) continue;
    const db = userDb(base, runAs);
    let next = r.next_run_on, count = r.occurrences;
    for (let n = 0; next <= today && n < 12; n++) {
      if ((r.end_date && next > r.end_date) || (r.max_occurrences != null && count >= r.max_occurrences)) break;
      // claim this date first, so a crash or a second run can't make it twice
      const following = nextDate(next, r.interval_unit, r.interval_every, r.day_of_month);
      const claimed = await base.query(`update recurring_templates set next_run_on = $3, occurrences = occurrences + 1, last_run_at = now() where id = $1 and next_run_on = $2 returning id`, [r.id, next, following]);
      if (!claimed.rows.length) break;
      try {
        const id = await makeOne(db, r.company_id, r.txn_type, r.template, next, r.id);
        made++;
        count++;
        await base.query(`update recurring_templates set last_error = null where id = $1`, [r.id]);
        if (r.txn_type === "invoice" && r.auto_send) {
          const to = (await base.query<{ emails: string[] }>(`select emails from contacts where id = $1`, [(r.template as InvoiceTemplate).customerId])).rows[0]?.emails ?? [];
          const num = (await base.query<{ doc_number: string | null; name: string }>(`select t.doc_number, co.name from transactions t join companies co on co.id = t.company_id where t.id = $1`, [id])).rows[0];
          if (to.length) {
            try {
              await sendInvoice(db, r.company_id, id, { to: to.join(", "), subject: `Invoice ${num.doc_number ?? ""} from ${num.name}`.replace(/\s+/g, " ") }, { appUrl: appUrl(), today, transport: opts.transport, backoffMs: opts.backoffMs });
              sent++;
            } catch (e) {
              console.error(`recurring invoice ${id} made but not sent: ${(e as Error).message}`);
            }
          }
        }
      } catch (e) {
        failures++;
        const msg = (e as Error).message.slice(0, 400);
        console.error(`recurring ${r.id} on ${next} failed: ${msg}`);
        // give the date back and stop the template, so nothing is skipped and the owner sees why
        await base.query(`update recurring_templates set next_run_on = $2, occurrences = greatest(occurrences - 1, 0), last_error = $3, is_active = false where id = $1`, [r.id, next, msg]);
        break;
      }
      next = following;
    }
    // finished: past its end date or number of times
    if ((r.end_date && next > r.end_date) || (r.max_occurrences != null && count >= r.max_occurrences)) {
      await base.query(`update recurring_templates set is_active = false, next_run_on = null where id = $1 and last_error is null`, [r.id]);
    }
  }
  return { made, sent, failures };
}
