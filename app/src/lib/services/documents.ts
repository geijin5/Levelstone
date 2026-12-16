import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import type { Db, Queryable } from "@/lib/db/core";
import { renderDocPdf, type DocPdf } from "@/lib/pdf/invoice";
import { getTransport, type Attachment, type Transport } from "@/lib/email/transport";
import { UserError } from "./lists";
import { taxLabel } from "@/lib/tax-label";
import { loadLogo } from "./logo";
import { getDocStyle } from "./doc-style";
import { getTransaction } from "./transactions";
import { fmtAddress, newViewToken, storeViewToken, sendInput, type PublicDoc } from "./sales";
import type { z } from "zod";

const money = (c: number | string | null) => (c == null ? "" : (Number(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));
const day = (iso: string | null) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : "");
const qtyText = (q: string | null) => (q == null ? "" : String(Number(q)));
const KIND: Record<string, DocPdf["kind"]> = { invoice: "Invoice", sales_receipt: "Sales receipt", credit_memo: "Credit memo", estimate: "Estimate" };

/** Subtotal, Discount, Shipping and Sales tax above the total, when a document has any of them */
export function adjustmentTotals(t: { subtotal_cents: number; discount_cents: number; discount_percent: string | null; shipping_cents: number; tax_cents?: number; tax_label?: string | null; tax_parts?: { name: string; percent: string }[] }): { label: string; value: string }[] {
  const tax = Number(t.tax_cents ?? 0);
  if (!t.discount_cents && !t.shipping_cents && !tax) return [];
  return [
    { label: "Subtotal", value: money(t.subtotal_cents) },
    ...(t.discount_cents ? [{ label: t.discount_percent ? `Discount (${Number(t.discount_percent)}%)` : "Discount", value: money(-t.discount_cents) }] : []),
    ...(t.shipping_cents ? [{ label: "Shipping", value: money(t.shipping_cents) }] : []),
    ...(tax ? [{ label: taxLabel(t), value: money(tax) }] : []),
  ];
}

type CompanyBits = { name: string; address: Record<string, string>; email: string | null; phone: string | null; logo_path: string | null };
async function companyBits(db: Queryable, companyId: string): Promise<CompanyBits> {
  const r = await db.query<CompanyBits>(`select name, address, settings->>'email' as email, settings->>'phone' as phone, logo_path from companies where id = $1`, [companyId]);
  return r.rows[0];
}

/** PDF data for a document in your own books (RLS applies) */
export async function docPdfData(db: Queryable, companyId: string, id: string, today: string): Promise<DocPdf | null> {
  const t = await getTransaction(db, companyId, id, today);
  if (t?.txn_type === "payment") return receiptPdfData(db, companyId, id);
  if (!t || !KIND[t.txn_type]) return null;
  const co = await companyBits(db, companyId);
  const isInvoice = t.txn_type === "invoice";
  const isEstimate = t.txn_type === "estimate";
  const above = adjustmentTotals(t);
  const paid = isInvoice && t.total_cents !== t.balance_cents ? money(t.total_cents - t.balance_cents) : null;
  const balance = t.status === "draft" ? money(t.total_cents) : isInvoice || t.txn_type === "credit_memo" ? money(t.balance_cents) : null;
  return {
    kind: isInvoice && t.doc_title === "statement" ? "Statement" : KIND[t.txn_type],
    number: t.doc_number,
    company: { name: co.name, address: fmtAddress(co.address), email: co.email, phone: co.phone, logo: await loadLogo(co.logo_path) },
    customer: { name: t.contact.display_name, address: fmtAddress(t.contact.billing_address) },
    date: day(t.txn_date),
    dueDate: isInvoice ? day(t.due_date) : null,
    terms: isInvoice ? t.terms : null,
    lines: t.lines.map((l) => ({ description: [l.item, l.description].filter(Boolean).join(": "), qty: qtyText(l.qty), rate: money(l.rate_cents), amount: money(l.amount_cents) })),
    total: money(t.total_cents),
    paid,
    balance,
    totals: above.length
      ? [...above, { label: "Total", value: money(t.total_cents), strong: !balance }, ...(paid ? [{ label: "Paid", value: paid }] : []),
         ...(balance ? [{ label: t.txn_type === "credit_memo" ? "Credit left" : "Balance due", value: balance, strong: true }] : [])]
      : undefined,
    facts: isEstimate && t.expires_on ? [["Expires", day(t.expires_on)]] : undefined,
    partyLabel: isEstimate ? "Prepared for" : undefined,
    message: t.customer_memo,
    status: t.status === "voided" ? "VOID" : t.status === "draft" ? "DRAFT" : isInvoice && t.balance_cents === 0 ? "PAID" : isEstimate && t.status === "accepted" ? "ACCEPTED" : null,
    style: await getDocStyle(db, companyId),
  };
}

/** PDF data for the customer's view (looked up by token) */
export async function publicPdfData(d: PublicDoc): Promise<DocPdf> {
  return {
    kind: d.doc_title === "statement" ? "Statement" : "Invoice",
    number: d.doc_number,
    company: { name: d.company, address: fmtAddress(d.company_address), email: d.company_email, phone: d.company_phone, logo: await loadLogo(d.company_logo_path) },
    customer: { name: d.customer, address: fmtAddress(d.customer_address) },
    date: day(d.txn_date),
    dueDate: day(d.due_date),
    terms: d.terms,
    lines: d.lines.map((l) => ({ description: [l.item, l.description].filter(Boolean).join(": "), qty: qtyText(l.qty), rate: money(l.rate_cents), amount: money(l.amount_cents) })),
    total: money(d.total_cents),
    paid: d.paid_cents ? money(d.paid_cents) : null,
    balance: money(d.balance_cents),
    totals: adjustmentTotals(d).length
      ? [...adjustmentTotals(d), { label: "Total", value: money(d.total_cents) }, ...(d.paid_cents ? [{ label: "Paid", value: money(d.paid_cents) }] : []), { label: "Balance due", value: money(d.balance_cents), strong: true }]
      : undefined,
    message: d.customer_memo,
    status: d.voided ? "VOID" : d.balance_cents === 0 ? "PAID" : null,
  };
}

export const pdfFileName = (d: DocPdf) => {
  const id = d.number ?? (d.kind === "Payment receipt" ? d.date.replace(/\//g, "-") : null);
  return `${d.kind.replace(/\s+/g, "-")}${id ? `-${id}` : ""}.pdf`;
};

/**
 * PDF data for a customer payment, laid out like the invoice: the business and its logo, who paid,
 * the date, method and reference, each invoice it paid (its total, what's still owed, what this
 * payment put toward it), any amount kept as credit, and the amount received.
 */
export async function receiptPdfData(db: Queryable, companyId: string, paymentId: string): Promise<DocPdf | null> {
  const p = (await db.query<{ total_cents: number; balance_cents: number; txn_date: string; ref_no: string | null; method: string | null; voided: boolean; customer: string; billing_address: Record<string, string> | null; memo: string | null }>(
    `select t.total_cents, t.balance_cents, t.txn_date::text as txn_date, t.doc_number as ref_no, pm.name as method, t.voided_at is not null as voided,
            c.display_name as customer, c.billing_address, t.customer_memo as memo
       from transactions t join contacts c on c.id = t.contact_id left join payment_methods pm on pm.id = t.payment_method_id
      where t.id = $1 and t.company_id = $2 and t.txn_type = 'payment'`,
    [paymentId, companyId],
  )).rows[0];
  if (!p) return null;
  const apps = (await db.query<{ id: string; doc_number: string | null; txn_date: string; total_cents: number; amount_cents: number; balance_cents: number }>(
    `select i.id, i.doc_number, i.txn_date::text as txn_date, i.total_cents, l.amount_cents, i.balance_cents
       from transaction_links l join transactions i on i.id = l.to_transaction_id
      where l.from_transaction_id = $1 and l.company_id = $2 and l.link_type = 'payment_application'
      order by i.txn_date, i.doc_number`,
    [paymentId, companyId],
  )).rows;
  // what each invoice was for: its products and services, listed under it
  const items = apps.length ? (await db.query<{ transaction_id: string; item: string | null; description: string | null; qty: string | null; rate_cents: string | null; amount_cents: string }>(
    `select l.transaction_id, it.name as item, l.description, l.qty::text as qty, l.rate_cents::text as rate_cents, l.amount_cents::text as amount_cents
       from transaction_lines l left join items it on it.id = l.item_id
      where l.transaction_id = any($1::uuid[]) and l.line_kind in ('item','category','description')
      order by l.line_no`,
    [apps.map((a) => a.id)],
  )).rows : [];
  const itemLines = (invoiceId: string) => items.filter((l) => l.transaction_id === invoiceId && (l.item || l.description)).slice(0, 60).map((l) => {
    const what = [l.item, l.description].filter(Boolean).join(": ");
    const q = qtyText(l.qty);
    const each = l.rate_cents != null && q && q !== "1" ? ` (${q} × ${money(Number(l.rate_cents))})` : "";
    return { description: `– ${what}${each}`, qty: Number(l.amount_cents) ? money(Number(l.amount_cents)) : "", rate: "", amount: "" };
  });
  const co = await companyBits(db, companyId);
  const credit = Number(p.balance_cents);
  return {
    kind: "Payment receipt",
    style: await getDocStyle(db, companyId),
    number: null,
    company: { name: co.name, address: fmtAddress(co.address), email: co.email, phone: co.phone, logo: await loadLogo(co.logo_path) },
    customer: { name: p.customer, address: fmtAddress(p.billing_address ?? {}) },
    partyLabel: "Received from",
    date: day(p.txn_date),
    facts: [["Method", p.method ?? ""], ["Reference", p.ref_no ?? ""]],
    columns: ["Paid toward", "Invoice total", "Still owed", "Paid"],
    lines: [
      ...apps.flatMap((a) => [{
        description: `Invoice ${a.doc_number ?? ""}`.trim() + `, dated ${day(a.txn_date)}`,
        qty: money(a.total_cents),
        rate: Number(a.balance_cents) === 0 ? "Paid in full" : money(a.balance_cents),
        amount: money(a.amount_cents),
      }, ...itemLines(a.id)]),
      ...(credit > 0 ? [{ description: "Kept as credit toward your next invoice", qty: "", rate: "", amount: money(credit) }] : []),
    ],
    total: money(p.total_cents),
    totals: [{ label: "Amount received", value: money(p.total_cents), strong: true }],
    message: p.memo || "Thank you for your payment.",
    status: p.voided ? "VOID" : "PAID",
  };
}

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
  const est = t?.txn_type === "estimate";
  if (!t || (t.txn_type !== "invoice" && !est)) throw new UserError("That invoice no longer exists");
  const noun = est ? "Estimate" : t.doc_title === "statement" ? "Statement" : "Invoice";
  if (t.status === "voided") throw new UserError(`A void ${noun.toLowerCase()} can't be sent`);
  if (t.status === "draft") throw new UserError("Finish this draft before you send it. A draft isn't in your books yet, so there's nothing for the customer to pay.");
  if (est && t.status === "closed") throw new UserError("This estimate is already an invoice. Send the invoice instead.");
  const token = newViewToken();
  const data = (await docPdfData(db, companyId, id, opts.today))!;
  const pdf = await renderDocPdf(data);
  const link = `${opts.appUrl}/${est ? "estimate" : "pay"}/${token}`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, transaction_id, kind, to_emails, subject, idempotency_key) values ($1,$2,$3,$4,$5,$6) returning id`,
    [companyId, id, est ? "estimate" : "invoice", input.to, input.subject, `${est ? "estimate" : "invoice"}:${id}:${Date.now()}`],
  );
  const when = est ? (t.expires_on ? `, good until ${day(t.expires_on)}` : "") : t.due_date ? `, due ${data.dueDate}` : "";
  const text = `${input.message ? input.message + "\n\n" : ""}${noun} ${t.doc_number ?? ""} for ${data.total}${when}.\n\n${est ? "View it, and accept or decline it, online" : "View it online"}: ${link}\n\nThe PDF is attached.\n\n${data.company.name}`;
  // the logo travels inside the email as an inline image, so it shows without loading anything from the web
  const logo = data.company.logo;
  const logoImg = logo ? `<p><img src="cid:logo" alt="${escapeHtml(data.company.name)}" style="display:block;max-width:200px;max-height:64px;height:auto;border:0"></p>` : "";
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">${logoImg}${input.message ? `<p>${escapeHtml(input.message).replace(/\n/g, "<br>")}</p>` : ""}<p>${noun} ${escapeHtml(t.doc_number ?? "")} for <strong>${data.total}</strong>${when}.</p><p><a href="${link}" style="display:inline-block;padding:10px 16px;border-radius:6px;background:${data.style?.accent ?? BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};text-decoration:none;font-weight:600">${est ? "View and respond" : `View the ${noun.toLowerCase()}`}</a></p><p style="color:${BRAND_COLORS.muted}">The PDF is attached.<br>${escapeHtml(data.company.name)}</p></div>`;
  const attachments: Attachment[] = [{ name: pdfFileName(data), contentType: "application/pdf", content: pdf }];
  if (logo) attachments.push({ name: logo.mime === "image/png" ? "logo.png" : "logo.jpg", contentType: logo.mime, content: logo.bytes, contentId: "logo" });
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
        const r = await transport.send({ to, subject: input.subject, text, html, tag: est ? "estimate" : "invoice", replyTo: opts.replyTo ?? undefined, fromName: `${data.company.name} via ${APP_NAME}`, attachments });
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

export type ReceiptResult =
  | { status: "sent"; to: string[]; failed: string[] }
  | { status: "no_email" }        // the customer has no email address on file
  | { status: "already_sent" }    // this payment's automatic receipt went out before
  | { status: "failed"; error: string };

/**
 * Emails the customer a receipt for a payment: the amount, what it paid and what's still owed on
 * each invoice, from the business (its name on the From line, its logo, replies to its email).
 *
 * It goes to the addresses the paid invoice was last sent to, or else the customer's emails. Each
 * payment's automatic receipt is sent at most once (the idempotency key `receipt:<payment>`); a
 * resend from the payment's page passes `again` to send another. Failures are logged in
 * email_messages and returned, never thrown: the payment is already in the books either way.
 */
export async function sendPaymentReceipt(
  db: Queryable,
  companyId: string,
  paymentId: string,
  opts: { again?: boolean; replyTo?: string | null; transport?: Transport; backoffMs?: number[] } = {},
): Promise<ReceiptResult> {
  const p = (await db.query<{ total_cents: number; balance_cents: number; txn_date: string; ref_no: string | null; method: string | null; voided: boolean; customer: string; emails: string[] }>(
    `select t.total_cents, t.balance_cents, t.txn_date::text as txn_date, t.doc_number as ref_no, pm.name as method, t.voided_at is not null as voided,
            c.display_name as customer, c.emails
       from transactions t join contacts c on c.id = t.contact_id left join payment_methods pm on pm.id = t.payment_method_id
      where t.id = $1 and t.company_id = $2 and t.txn_type = 'payment'`,
    [paymentId, companyId],
  )).rows[0];
  if (!p) throw new UserError("That payment no longer exists");
  if (p.voided) throw new UserError("A void payment has no receipt to send");
  const apps = (await db.query<{ doc_number: string | null; amount_cents: number; balance_cents: number; bill_email: string[] | null }>(
    `select i.doc_number, l.amount_cents, i.balance_cents, i.bill_email
       from transaction_links l join transactions i on i.id = l.to_transaction_id
      where l.from_transaction_id = $1 and l.company_id = $2 and l.link_type = 'payment_application'
      order by i.txn_date, i.doc_number`,
    [paymentId, companyId],
  )).rows;
  const to = [...new Set(apps.find((a) => a.bill_email?.length)?.bill_email ?? p.emails)].filter(Boolean);
  if (!to.length) return { status: "no_email" };

  const co = await companyBits(db, companyId);
  const subject = `Receipt for your payment to ${co.name}`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, transaction_id, kind, to_emails, subject, idempotency_key) values ($1,$2,'payment_receipt',$3,$4,$5)
     on conflict (idempotency_key) do nothing returning id`,
    [companyId, paymentId, to, subject, opts.again ? `receipt:${paymentId}:${Date.now()}` : `receipt:${paymentId}`],
  );
  if (!msg.rows[0]) return { status: "already_sent" };

  const amount = money(p.total_cents);
  const credit = Number(p.balance_cents);
  const appRows = apps.map((a) => ({
    label: `Invoice ${a.doc_number ?? ""}`.trim(),
    paid: money(a.amount_cents),
    left: Number(a.balance_cents) === 0 ? "paid in full" : `${money(a.balance_cents)} still owed`,
  }));
  const how = [p.method, p.ref_no ? `ref. ${p.ref_no}` : null].filter(Boolean).join(", ");
  const text = [
    `Thank you. ${co.name} received your payment of ${amount} on ${day(p.txn_date)}${how ? ` (${how})` : ""}.`,
    appRows.length ? `It paid:\n${appRows.map((a) => `- ${a.label}: ${a.paid}, ${a.left}`).join("\n")}` : "",
    credit > 0 ? `${money(credit)} of it is kept as a credit toward your next invoice.` : "",
    `Your receipt is attached as a PDF. Questions? Reply to this email.`,
    co.name,
  ].filter(Boolean).join("\n\n");
  const logo = await loadLogo(co.logo_path);
  const muted = `color:${BRAND_COLORS.muted}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + (logo ? `<p><img src="cid:logo" alt="${escapeHtml(co.name)}" style="display:block;max-width:200px;max-height:64px;height:auto;border:0"></p>` : "")
    + `<p>Thank you. ${escapeHtml(co.name)} received your payment of <strong>${amount}</strong> on ${day(p.txn_date)}${how ? ` (${escapeHtml(how)})` : ""}.</p>`
    + (appRows.length ? `<table style="border-collapse:collapse;margin:0 0 16px">${appRows.map((a) => `<tr><td style="padding:4px 16px 4px 0">${escapeHtml(a.label)}</td><td style="padding:4px 16px 4px 0;text-align:right"><strong>${a.paid}</strong></td><td style="padding:4px 0;${muted}">${a.left}</td></tr>`).join("")}</table>` : "")
    + (credit > 0 ? `<p>${money(credit)} of it is kept as a credit toward your next invoice.</p>` : "")
    + `<p style="${muted}">Your receipt is attached as a PDF. Questions? Reply to this email.<br>${escapeHtml(co.name)}</p></div>`;
  const attachments: Attachment[] = logo ? [{ name: logo.mime === "image/png" ? "logo.png" : "logo.jpg", contentType: logo.mime, content: logo.bytes, contentId: "logo" }] : [];
  // the receipt as a PDF laid out like the invoice
  const pdfData = await receiptPdfData(db, companyId, paymentId);
  if (pdfData) attachments.push({ name: pdfFileName(pdfData), contentType: "application/pdf", content: await renderDocPdf(pdfData) });

  const transport = opts.transport ?? getTransport();
  const backoff = opts.backoffMs ?? [250, 1000];
  const delivered: string[] = [], failed: string[] = [];
  let providerId = "", last = "";
  for (const addr of to) {
    let ok = false;
    for (let attempt = 1; attempt <= backoff.length + 1 && !ok; attempt++) {
      try {
        const r = await transport.send({ to: addr, subject, text, html, tag: "payment_receipt", replyTo: co.email || opts.replyTo || undefined, fromName: `${co.name} via ${APP_NAME}`, attachments });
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
    await db.query(`update email_messages set status = 'failed', error = $2 where id = $1`, [msg.rows[0].id, last]);
    return { status: "failed", error: last };
  }
  await db.query(
    `update email_messages set status = 'sent', sent_at = now(), provider_message_id = $2, error = $3 where id = $1`,
    [msg.rows[0].id, providerId || null, failed.length ? `Not delivered to ${failed.join(", ")}: ${last}` : null],
  );
  return { status: "sent", to: delivered, failed };
}

/** the latest sends for an invoice (or receipts for a payment), for its view page */
export async function sendHistory(db: Queryable, companyId: string, id: string) {
  const r = await db.query<{ id: string; to_emails: string[]; status: string; sent_at: string | null; created_at: string }>(
    `select m.to_emails, m.status, (m.sent_at at time zone co.timezone)::date::text as sent_at, (m.created_at at time zone co.timezone)::date::text as created_at, m.id
       from email_messages m join companies co on co.id = m.company_id
      where m.company_id = $1 and m.transaction_id = $2 order by m.created_at desc limit 10`,
    [companyId, id],
  );
  return r.rows;
}
