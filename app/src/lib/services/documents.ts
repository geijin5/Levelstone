import { BRAND_COLORS } from "@/lib/brand";
import type { Db, Queryable } from "@/lib/db/core";
import { renderDocPdf, type DocPdf } from "@/lib/pdf/invoice";
import { getTransport, type Transport } from "@/lib/email/transport";
import { UserError } from "./lists";
import { getTransaction } from "./transactions";
import { fmtAddress, newViewToken, storeViewToken, sendInput, type PublicDoc } from "./sales";
import type { z } from "zod";

const money = (c: number | string | null) => (c == null ? "" : (Number(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));
const day = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : "");
const qtyText = (q: string | null) => (q == null ? "" : String(Number(q)));
const KIND: Record<string, DocPdf["kind"]> = { invoice: "Invoice", sales_receipt: "Sales receipt", credit_memo: "Credit memo" };

type CompanyBits = { name: string; address: Record<string, string>; email: string | null; phone: string | null };
async function companyBits(db: Queryable, companyId: string): Promise<CompanyBits> {
  const r = await db.query<CompanyBits>(`select name, address, settings->>'email' as email, settings->>'phone' as phone from companies where id = $1`, [companyId]);
  return r.rows[0];
}

/** PDF data for a document in your own books (RLS applies) */
export async function docPdfData(db: Queryable, companyId: string, id: string, today: string): Promise<DocPdf | null> {
  const t = await getTransaction(db, companyId, id, today);
  if (!t || !KIND[t.txn_type]) return null;
  const co = await companyBits(db, companyId);
  const isInvoice = t.txn_type === "invoice";
  return {
    kind: KIND[t.txn_type],
    number: t.doc_number,
    company: { name: co.name, address: fmtAddress(co.address), email: co.email, phone: co.phone },
    customer: { name: t.contact.display_name, address: fmtAddress(t.contact.billing_address) },
    date: day(t.txn_date),
    dueDate: isInvoice ? day(t.due_date) : null,
    terms: isInvoice ? t.terms : null,
    lines: t.lines.map((l) => ({ description: [l.item, l.description].filter(Boolean).join(": "), qty: qtyText(l.qty), rate: money(l.rate_cents), amount: money(l.amount_cents) })),
    total: money(t.total_cents),
    paid: isInvoice && t.total_cents !== t.balance_cents ? money(t.total_cents - t.balance_cents) : null,
    balance: t.status === "draft" ? money(t.total_cents) : isInvoice || t.txn_type === "credit_memo" ? money(t.balance_cents) : null,
    message: t.customer_memo,
    status: t.status === "voided" ? "VOID" : t.status === "draft" ? "DRAFT" : isInvoice && t.balance_cents === 0 ? "PAID" : null,
  };
}

/** PDF data for the customer's view (looked up by token) */
export function publicPdfData(d: PublicDoc): DocPdf {
  return {
    kind: "Invoice",
    number: d.doc_number,
    company: { name: d.company, address: fmtAddress(d.company_address), email: d.company_email, phone: d.company_phone },
    customer: { name: d.customer, address: fmtAddress(d.customer_address) },
    date: day(d.txn_date),
    dueDate: day(d.due_date),
    terms: d.terms,
    lines: d.lines.map((l) => ({ description: [l.item, l.description].filter(Boolean).join(": "), qty: qtyText(l.qty), rate: money(l.rate_cents), amount: money(l.amount_cents) })),
    total: money(d.total_cents),
    paid: d.paid_cents ? money(d.paid_cents) : null,
    balance: money(d.balance_cents),
    message: d.customer_memo,
    status: d.voided ? "VOID" : d.balance_cents === 0 ? "PAID" : null,
  };
}

export const pdfFileName = (d: DocPdf) => `${d.kind.replace(/\s+/g, "-")}${d.number ? `-${d.number}` : ""}.pdf`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Emails an invoice: a fresh customer link plus the PDF attached, one message per recipient.
 * Each recipient gets up to 3 attempts on their own, so a retry never repeats a delivered copy.
 * The new link replaces the old one only once at least one copy went out: a send that fails
 * completely leaves the invoice, and the customer's earlier link, as they were.
 * Every send is logged in email_messages (status, provider id, who it didn't reach).
 */
export async function sendInvoice(
  db: Pick<Db, "transaction" | "query">,
  companyId: string,
  id: string,
  raw: z.input<typeof sendInput>,
  opts: { appUrl: string; today: string; replyTo?: string | null; transport?: Transport; backoffMs?: number[] },
): Promise<{ to: string[]; failed: string[] }> {
  const input = sendInput.parse(raw);
  const t = await getTransaction(db, companyId, id, opts.today);
  if (!t || t.txn_type !== "invoice") throw new UserError("That invoice no longer exists");
  if (t.status === "voided") throw new UserError("A void invoice can't be sent");
  if (t.status === "draft") throw new UserError("Finish this draft before you send it. A draft isn't in your books yet, so there's nothing for the customer to pay.");
  const token = newViewToken();
  const data = (await docPdfData(db, companyId, id, opts.today))!;
  const pdf = await renderDocPdf(data);
  const link = `${opts.appUrl}/pay/${token}`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, transaction_id, kind, to_emails, subject, idempotency_key) values ($1,$2,'invoice',$3,$4,$5) returning id`,
    [companyId, id, input.to, input.subject, `invoice:${id}:${Date.now()}`],
  );
  const text = `${input.message ? input.message + "\n\n" : ""}Invoice ${t.doc_number ?? ""} for ${data.total}${t.due_date ? `, due ${data.dueDate}` : ""}.\n\nView it online: ${link}\n\nThe PDF is attached.\n\n${data.company.name}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">${input.message ? `<p>${escapeHtml(input.message).replace(/\n/g, "<br>")}</p>` : ""}<p>Invoice ${escapeHtml(t.doc_number ?? "")} for <strong>${data.total}</strong>${t.due_date ? `, due ${data.dueDate}` : ""}.</p><p><a href="${link}">View the invoice</a></p><p style="color:${BRAND_COLORS.muted}">The PDF is attached.<br>${escapeHtml(data.company.name)}</p></div>`;
  const transport = opts.transport ?? getTransport();
  const backoff = opts.backoffMs ?? [250, 1000];
  const delivered: string[] = [];
  const failed: string[] = [];
  let providerId = "";
  let last = "";
  for (const to of input.to) {
    let ok = false;
    for (let attempt = 1; attempt <= backoff.length + 1 && !ok; attempt++) {
      try {
        const r = await transport.send({ to, subject: input.subject, text, html, tag: "invoice", replyTo: opts.replyTo ?? undefined, attachments: [{ name: pdfFileName(data), contentType: "application/pdf", content: pdf }] });
        providerId ||= r.id;
        ok = true;
      } catch (e) {
        last = String((e as Error).message ?? e).slice(0, 400);
        if (attempt <= backoff.length) await new Promise((res) => setTimeout(res, backoff[attempt - 1]));
      }
    }
    (ok ? delivered : failed).push(to);
  }
  if (delivered.length === 0) {
    await db.query(`update email_messages set status = 'failed', error = $2 where id = $1`, [msg.rows[0].id, last]);
    throw new UserError("The email couldn't be sent. Nothing was marked as sent. Try again in a minute.");
  }
  await db.transaction(async (tx) => {
    await storeViewToken(tx, companyId, id, token);
    await tx.query(
      `update email_messages set status = 'sent', sent_at = now(), provider_message_id = $2, error = $3 where id = $1`,
      [msg.rows[0].id, providerId || null, failed.length ? `Not delivered to ${failed.join(", ")}: ${last}` : null],
    );
    await tx.query(
      `update transactions set sent_at = coalesce(sent_at, now()), bill_email = $3, status = case when status = 'open' then 'sent' else status end where id = $1 and company_id = $2`,
      [id, companyId, input.to],
    );
  });
  return { to: delivered, failed };
}

/** the latest sends for an invoice, for its view page */
export async function sendHistory(db: Queryable, companyId: string, id: string) {
  const r = await db.query<{ id: string; to_emails: string[]; status: string; sent_at: string | null; created_at: string }>(
    `select m.to_emails, m.status, (m.sent_at at time zone co.timezone)::date::text as sent_at, (m.created_at at time zone co.timezone)::date::text as created_at, m.id
       from email_messages m join companies co on co.id = m.company_id
      where m.company_id = $1 and m.transaction_id = $2 order by m.created_at desc limit 10`,
    [companyId, id],
  );
  return r.rows;
}
