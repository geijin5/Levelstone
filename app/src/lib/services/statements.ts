import "server-only";
import { z } from "zod";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import type { Queryable } from "@/lib/db/core";
import { renderDocPdf, type DocPdf } from "@/lib/pdf/invoice";
import { getTransport, type Attachment, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { emailList, fmtAddress } from "./sales";
import { UserError } from "./lists";
import { loadLogo } from "./logo";
import { getDocStyle } from "./doc-style";

/**
 * Customer statements: everything a customer still owes on a date (each open invoice, when it was
 * due and what's left on it), less any unused credit, as a PDF in the invoice's layout. Download it
 * or email it from the business.
 */
export type StatementItem = { id: string; kind: "invoice" | "credit"; label: string; txn_date: string; due_date: string | null; total_cents: number; open_cents: number; overdue: boolean; days_late: number };
export type Statement = {
  customer: { id: string; name: string; emails: string[]; address: string[] };
  asOf: string;
  items: StatementItem[];
  owedCents: number;
  creditCents: number;
  overdueCents: number;
  dueCents: number;
  aging: { current: number; d1_30: number; d31_60: number; d61_90: number; over90: number };
};

const DAY = 86400000;
const money = (c: number) => (c < 0 ? "-" : "") + (Math.abs(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : "");

/** what the customer owes today: open invoices and unused credit (payments and credit memos) */
export async function customerStatement(db: Queryable, companyId: string, customerId: string, asOf: string): Promise<Statement | null> {
  const c = (await db.query<{ id: string; display_name: string; emails: string[]; billing_address: Record<string, string> }>(
    `select id, display_name, emails, billing_address from contacts where id = $1 and company_id = $2 and kind = 'customer'`, [customerId, companyId],
  )).rows[0];
  if (!c) return null;
  const rows = (await db.query<{ id: string; txn_type: string; doc_number: string | null; txn_date: string; due_date: string | null; total_cents: string; balance_cents: string }>(
    `select id, txn_type, doc_number, txn_date::text as txn_date, due_date::text as due_date, total_cents, balance_cents
       from transactions
      where company_id = $1 and contact_id = $2 and voided_at is null and status <> 'draft' and balance_cents > 0
        and txn_type in ('invoice','payment','credit_memo') and txn_date <= $3::date
      order by txn_type <> 'invoice', txn_date, doc_number`,
    [companyId, customerId, asOf],
  )).rows;
  const aging = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, over90: 0 };
  const items: StatementItem[] = rows.map((r) => {
    const open = Number(r.balance_cents);
    if (r.txn_type !== "invoice") {
      const what = r.txn_type === "payment" ? "Unused payment" : `Credit memo ${r.doc_number ?? ""}`.trim();
      return { id: r.id, kind: "credit", label: `${what}, ${day(r.txn_date)}`, txn_date: r.txn_date, due_date: null, total_cents: Number(r.total_cents), open_cents: -open, overdue: false, days_late: 0 };
    }
    const late = r.due_date ? Math.max(0, Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${r.due_date}T00:00:00Z`)) / DAY)) : 0;
    if (late === 0) aging.current += open;
    else if (late <= 30) aging.d1_30 += open;
    else if (late <= 60) aging.d31_60 += open;
    else if (late <= 90) aging.d61_90 += open;
    else aging.over90 += open;
    return { id: r.id, kind: "invoice", label: `Invoice ${r.doc_number ?? ""}`.trim() + `, ${day(r.txn_date)}`, txn_date: r.txn_date, due_date: r.due_date, total_cents: Number(r.total_cents), open_cents: open, overdue: late > 0, days_late: late };
  });
  const owedCents = items.filter((i) => i.kind === "invoice").reduce((s, i) => s + i.open_cents, 0);
  const creditCents = -items.filter((i) => i.kind === "credit").reduce((s, i) => s + i.open_cents, 0);
  return {
    customer: { id: c.id, name: c.display_name, emails: c.emails, address: fmtAddress(c.billing_address) },
    asOf, items, owedCents, creditCents,
    overdueCents: items.filter((i) => i.overdue).reduce((s, i) => s + i.open_cents, 0),
    dueCents: owedCents - creditCents,
    aging,
  };
}

/** the statement as PDF data, in the invoice's layout */
export async function statementPdfData(db: Queryable, companyId: string, s: Statement): Promise<DocPdf> {
  const co = (await db.query<{ name: string; address: Record<string, string>; email: string | null; phone: string | null; logo_path: string | null }>(
    `select name, address, settings->>'email' as email, settings->>'phone' as phone, logo_path from companies where id = $1`, [companyId],
  )).rows[0];
  const a = s.aging;
  return {
    kind: "Statement",
    style: await getDocStyle(db, companyId),
    number: null,
    company: { name: co.name, address: fmtAddress(co.address), email: co.email, phone: co.phone, logo: await loadLogo(co.logo_path) },
    customer: { name: s.customer.name, address: s.customer.address },
    partyLabel: "Statement for",
    date: day(s.asOf),
    facts: [["Amount due", money(Math.max(0, s.dueCents))]],
    columns: ["Item", "Due", "Total", "Still owed"],
    lines: s.items.map((i) => ({
      description: i.overdue ? `${i.label} (${i.days_late} day${i.days_late === 1 ? "" : "s"} overdue)` : i.label,
      qty: i.due_date ? day(i.due_date) : "",
      rate: money(i.total_cents),
      amount: money(i.open_cents),
    })),
    total: money(s.dueCents),
    totals: [
      ...(s.items.some((i) => i.overdue) ? [
        { label: "Not yet due", value: money(a.current) },
        ...(a.d1_30 ? [{ label: "1 to 30 days overdue", value: money(a.d1_30) }] : []),
        ...(a.d31_60 ? [{ label: "31 to 60 days overdue", value: money(a.d31_60) }] : []),
        ...(a.d61_90 ? [{ label: "61 to 90 days overdue", value: money(a.d61_90) }] : []),
        ...(a.over90 ? [{ label: "Over 90 days overdue", value: money(a.over90) }] : []),
      ] : []),
      ...(s.creditCents ? [{ label: "Less unused credit", value: money(-s.creditCents) }] : []),
      { label: s.dueCents < 0 ? "Credit in your favor" : "Amount due", value: money(Math.abs(s.dueCents)), strong: true },
    ],
    message: s.items.length ? "Thank you for your business. If you've paid since this date, thank you, and please ignore what's been paid." : "Nothing is owed. Thank you for your business.",
    status: s.items.length && s.dueCents <= 0 ? "PAID" : null,
  };
}

export const statementFileName = (s: Statement) => `Statement-${s.customer.name.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "customer"}-${s.asOf}.pdf`;

export const statementSendInput = z.object({
  to: emailList.refine((l) => l.length > 0, "Enter at least one email"),
  message: z.string().trim().max(2000, "Keep the message under 2,000 characters").optional().transform((v) => v || null),
});

const escapeHtml = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export async function sendStatement(
  db: Queryable,
  companyId: string,
  customerId: string,
  raw: z.input<typeof statementSendInput>,
  opts: { today: string; replyTo?: string | null; transport?: Transport; backoffMs?: number[] },
): Promise<{ to: string[]; failed: string[] }> {
  const input = statementSendInput.parse(raw);
  const s = await customerStatement(db, companyId, customerId, opts.today);
  if (!s) throw new UserError("That customer no longer exists");
  const data = await statementPdfData(db, companyId, s);
  const co = data.company;
  const subject = `Statement from ${co.name}`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'statement', $2, $3, $4) returning id`,
    [companyId, input.to, subject, `statement:${customerId}:${Date.now()}`],
  );
  const due = s.dueCents > 0 ? `${money(s.dueCents)} is due${s.overdueCents ? `, ${money(s.overdueCents)} of it overdue` : ""}.` : "Nothing is owed. Thank you!";
  const text = [input.message, `Your statement from ${co.name} as of ${day(s.asOf)}: ${due}`, "The statement is attached as a PDF. Questions? Reply to this email.", co.name].filter(Boolean).join("\n\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + (co.logo ? `<p><img src="cid:logo" alt="${escapeHtml(co.name)}" style="display:block;max-width:200px;max-height:64px;height:auto;border:0"></p>` : "")
    + (input.message ? `<p>${escapeHtml(input.message).replace(/\n/g, "<br>")}</p>` : "")
    + `<p>Your statement from ${escapeHtml(co.name)} as of ${day(s.asOf)}: <strong>${escapeHtml(due)}</strong></p>`
    + `<p style="color:${BRAND_COLORS.muted}">The statement is attached as a PDF. Questions? Reply to this email.<br>${escapeHtml(co.name)}</p></div>`;
  const attachments: Attachment[] = [{ name: statementFileName(s), contentType: "application/pdf", content: await renderDocPdf(data) }];
  if (co.logo) attachments.push({ name: co.logo.mime === "image/png" ? "logo.png" : "logo.jpg", contentType: co.logo.mime, content: co.logo.bytes, contentId: "logo" });
  const d = await deliverEach(opts.transport ?? getTransport(), input.to, {
    subject, text, html, tag: "statement", replyTo: co.email || opts.replyTo || undefined, fromName: `${co.name} via ${APP_NAME}`, attachments,
  }, opts.backoffMs);
  await recordDelivery(db, msg.rows[0].id, d);
  if (!d.delivered.length) throw new UserError("The email couldn't be sent. Try again in a minute.");
  return { to: d.delivered, failed: d.failed };
}

/** customers with something open, for the statement picker */
export async function statementCustomers(db: Queryable, companyId: string) {
  return (await db.query<{ id: string; display_name: string; open_cents: string }>(
    `select c.id, c.display_name,
            coalesce(sum(case when t.txn_type = 'invoice' then t.balance_cents else -t.balance_cents end) filter (where t.id is not null), 0)::bigint as open_cents
       from contacts c
       left join transactions t on t.contact_id = c.id and t.voided_at is null and t.status <> 'draft' and t.balance_cents > 0 and t.txn_type in ('invoice','payment','credit_memo')
      where c.company_id = $1 and c.kind = 'customer' and c.is_active
      group by c.id order by c.display_name`,
    [companyId],
  )).rows.map((r) => ({ ...r, open_cents: Number(r.open_cents) }));
}
