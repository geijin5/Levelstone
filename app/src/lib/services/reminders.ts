import "server-only";
import { z } from "zod";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import type { Queryable } from "@/lib/db/core";
import { appUrl } from "@/lib/auth/session";
import { renderDocPdf } from "@/lib/pdf/invoice";
import { getTransport, type Attachment, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { companyToday } from "./company";
import { docPdfData, pdfFileName } from "./documents";
import { UserError } from "./lists";
import { newViewToken, storeViewToken } from "./sales";

/**
 * Overdue invoice reminders. When a company turns them on (Settings → Automatic emails), the daily
 * job emails the customer a set number of days after an invoice's due date (3, 14 and 30 unless
 * changed) while it's still unpaid: the amount still owed, a fresh link to view and pay it, and the
 * invoice PDF. Each step goes once per invoice. A customer can be left out (send_reminders).
 */
export type ReminderSettings = { enabled: boolean; days: number[] };
export const DEFAULT_REMINDERS: ReminderSettings = { enabled: false, days: [3, 14, 30] };
/** a step is only sent within this many days of its date, so turning reminders on doesn't email
 *  customers about invoices that went overdue long ago */
export const STEP_WINDOW_DAYS = 7;

export const reminderInput = z.object({
  enabled: z.boolean(),
  days: z.array(z.coerce.number().int("Use whole days").min(1, "At least 1 day after the due date").max(365, "At most 365 days"))
    .min(1, "Choose at least one reminder").max(5, "At most 5 reminders")
    .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
});

export function remindersOf(settings: Record<string, unknown> | null | undefined): ReminderSettings {
  const r = reminderInput.safeParse(settings?.reminders);
  return r.success ? r.data : DEFAULT_REMINDERS;
}

const DAY = 86400000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** the reminder step due today for an invoice due on `due`, or null */
export function stepDue(due: string, today: string, days: number[]): number | null {
  const late = daysBetween(due, today);
  const step = [...days].sort((a, b) => b - a).find((d) => late >= d);
  return step != null && late - step <= STEP_WINDOW_DAYS ? step : null;
}

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export type ReminderResult = { status: "sent"; to: string[] } | { status: "already_sent" } | { status: "no_email" } | { status: "not_owed" } | { status: "failed"; error: string };

/** one reminder for one invoice; `step` is the days-overdue step (the idempotency key), or "manual" */
export async function sendOverdueReminder(
  db: Queryable,
  companyId: string,
  invoiceId: string,
  step: number | "manual",
  opts: { today: string; appUrl?: string; transport?: Transport; backoffMs?: number[] },
): Promise<ReminderResult> {
  const inv = (await db.query<{ doc_number: string | null; due_date: string | null; total_cents: string; balance_cents: string; status: string; voided: boolean; customer: string; to: string[]; co_name: string; co_email: string | null; doc_title: string | null }>(
    `select t.doc_number, t.details->>'doc_title' as doc_title, t.due_date::text as due_date, t.total_cents, t.balance_cents, t.status, t.voided_at is not null as voided, c.display_name as customer,
            coalesce(nullif(t.bill_email, '{}'), c.emails) as to, co.name as co_name, co.settings->>'email' as co_email
       from transactions t join contacts c on c.id = t.contact_id join companies co on co.id = t.company_id
      where t.id = $1 and t.company_id = $2 and t.txn_type = 'invoice'`,
    [invoiceId, companyId],
  )).rows[0];
  if (!inv) throw new UserError("That invoice no longer exists");
  if (inv.voided || inv.status === "draft" || Number(inv.balance_cents) <= 0) return { status: "not_owed" };
  const to = [...new Set(inv.to ?? [])].filter(Boolean);
  if (!to.length) return { status: "no_email" };

  const num = inv.doc_number ?? "";
  const noun = inv.doc_title === "statement" ? "statement" : "invoice";
  const late = inv.due_date ? daysBetween(inv.due_date, opts.today) : 0;
  const lateText = late > 0 ? `${late} day${late === 1 ? "" : "s"} overdue` : "due";
  const subject = `Reminder: ${noun} ${num} from ${inv.co_name} is ${lateText}`.replace(/\s+/g, " ");
  const key = step === "manual" ? `reminder:${invoiceId}:manual:${Date.now()}` : `reminder:${invoiceId}:${step}`;
  const claimed = await db.query<{ id: string }>(
    `insert into email_messages (company_id, transaction_id, kind, to_emails, subject, idempotency_key) values ($1, $2, 'reminder', $3, $4, $5)
     on conflict (idempotency_key) do nothing returning id`,
    [companyId, invoiceId, to, subject, key],
  );
  if (!claimed.rows[0]) return { status: "already_sent" };

  const data = (await docPdfData(db, companyId, invoiceId, opts.today))!;
  const token = newViewToken();
  const link = `${opts.appUrl ?? appUrl()}/pay/${token}`;
  const owed = money(Number(inv.balance_cents));
  const partly = Number(inv.balance_cents) < Number(inv.total_cents);
  const lines = [
    `Hi ${inv.customer},`,
    `This is a friendly reminder that ${noun} ${num} for ${money(Number(inv.total_cents))}${inv.due_date ? ` was due on ${data.dueDate}` : ""}. ${partly ? `Thank you for what you've paid so far; ${owed} is still owed.` : `${owed} is still owed.`}`,
    `View and pay it online: ${link}`,
    `The ${noun} is attached. If you've already paid, thank you, and please ignore this reminder.`,
    inv.co_name,
  ];
  const logo = data.company.logo;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + (logo ? `<p><img src="cid:logo" alt="${escapeHtml(inv.co_name)}" style="display:block;max-width:200px;max-height:64px;height:auto;border:0"></p>` : "")
    + `<p>Hi ${escapeHtml(inv.customer)},</p>`
    + `<p>This is a friendly reminder that ${noun} ${escapeHtml(num)} for ${money(Number(inv.total_cents))}${inv.due_date ? ` was due on ${data.dueDate}` : ""}. ${partly ? "Thank you for what you've paid so far; " : ""}<strong>${owed}</strong> is still owed.</p>`
    + `<p><a href="${link}">View and pay the ${noun}</a></p>`
    + `<p style="color:${BRAND_COLORS.muted}">The ${noun} is attached. If you've already paid, thank you, and please ignore this reminder.<br>${escapeHtml(inv.co_name)}</p></div>`;
  const attachments: Attachment[] = [{ name: pdfFileName(data), contentType: "application/pdf", content: await renderDocPdf(data) }];
  if (logo) attachments.push({ name: logo.mime === "image/png" ? "logo.png" : "logo.jpg", contentType: logo.mime, content: logo.bytes, contentId: "logo" });

  const d = await deliverEach(opts.transport ?? getTransport(), to, {
    subject, text: lines.join("\n\n"), html, tag: "reminder", replyTo: inv.co_email || undefined, fromName: `${inv.co_name} via ${APP_NAME}`, attachments,
  }, opts.backoffMs);
  // the new link replaces the old one only once a copy went out
  if (d.delivered.length) await storeViewToken(db, companyId, invoiceId, token);
  await recordDelivery(db, claimed.rows[0].id, d);
  return d.delivered.length ? { status: "sent", to: d.delivered } : { status: "failed", error: d.last };
}

/** the daily run: every company with reminders on, every unpaid invoice whose step is due */
export async function runOverdueReminders(base: Queryable, opts: { now?: Date; transport?: Transport; backoffMs?: number[] } = {}): Promise<{ sent: number; failures: number }> {
  const cos = (await base.query<{ id: string; timezone: string; settings: Record<string, unknown> }>(
    `select id, timezone, settings from companies where (settings->'reminders'->>'enabled')::boolean is true`,
  )).rows;
  let sent = 0, failures = 0;
  for (const c of cos) {
    const today = companyToday(c, opts.now);
    const { days } = remindersOf(c.settings);
    const invoices = (await base.query<{ id: string; due_date: string }>(
      `select t.id, t.due_date::text as due_date
         from transactions t join contacts ct on ct.id = t.contact_id
        where t.company_id = $1 and t.txn_type = 'invoice' and t.voided_at is null and t.status <> 'draft'
          and t.balance_cents > 0 and t.due_date < $2::date and ct.send_reminders`,
      [c.id, today],
    )).rows;
    for (const inv of invoices) {
      const step = stepDue(inv.due_date, today, days);
      if (step == null) continue;
      try {
        const r = await sendOverdueReminder(base, c.id, inv.id, step, { today, transport: opts.transport, backoffMs: opts.backoffMs });
        if (r.status === "sent") sent++;
        if (r.status === "failed") { failures++; console.error(`reminder for invoice ${inv.id} not sent: ${r.error}`); }
      } catch (e) {
        failures++;
        console.error(`reminder for invoice ${inv.id} failed: ${(e as Error).message}`);
      }
    }
  }
  return { sent, failures };
}

/** admins only (RLS on companies) */
export async function setReminderSettings(db: Queryable, companyId: string, input: z.input<typeof reminderInput>): Promise<ReminderSettings> {
  const s = reminderInput.parse(input);
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('reminders', $2::jsonb) where id = $1 returning id`, [companyId, JSON.stringify(s)]);
  if (!r.rows.length) throw new UserError("Only an admin can change automatic emails.");
  return s;
}

export async function setCustomerReminders(db: Queryable, companyId: string, contactId: string, on: boolean): Promise<void> {
  const r = await db.query(`update contacts set send_reminders = $3, updated_at = now() where id = $1 and company_id = $2 and kind = 'customer' returning id`, [contactId, companyId, on]);
  if (!r.rows.length) throw new UserError("That customer no longer exists");
}

/** for the settings page: recent reminders */
export async function recentReminders(db: Queryable, companyId: string) {
  return (await db.query<{ subject: string; to_emails: string[]; status: string; sent_at: string | null; transaction_id: string }>(
    `select m.subject, m.to_emails, m.status, (m.sent_at at time zone co.timezone)::date::text as sent_at, m.transaction_id
       from email_messages m join companies co on co.id = m.company_id
      where m.company_id = $1 and m.kind = 'reminder' order by m.created_at desc limit 10`,
    [companyId],
  )).rows;
}
