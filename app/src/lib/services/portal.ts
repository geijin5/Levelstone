import "server-only";
import { APP_NAME, BRAND_COLORS } from "@/lib/brand";
import type { Queryable } from "@/lib/db/core";
import { hashToken, looksLikeToken, newToken } from "@/lib/auth/tokens";
import { canEncrypt, decryptField, encryptField } from "@/lib/crypto/secrets";
import { getTransport, type Transport } from "@/lib/email/transport";
import { deliverEach, recordDelivery } from "@/lib/email/deliver";
import { UserError } from "./lists";
import { emailList } from "./sales";
import { getDocStyle } from "./doc-style";

/**
 * The customer portal: one private link per customer, showing every invoice from this business
 * (open and paid), what they owe, and their statement. From it they open any invoice on the
 * usual invoice page, where they can pay it. No login: the link is the key. The business can
 * make a new link (the old one stops working) or turn the portal off.
 *
 * The portal's own reads go through the owner connection, scoped by the token's company and
 * customer, because the customer isn't a member of the books.
 */

export type PortalInfo = { url: string | null; created_at: string; last_opened_at: string | null };

const portalUrl = (appUrl: string, token: string) => `${appUrl}/portal/${token}`;

/** the business's side: the customer's portal link, if there is one (null url: made without an encryption key, so it can't be shown again) */
export async function getPortal(db: Queryable, companyId: string, contactId: string, appUrl: string): Promise<PortalInfo | null> {
  const r = (await db.query<{ token_encrypted: string | null; created_at: string; last_opened_at: string | null }>(
    `select token_encrypted, created_at::text as created_at, last_opened_at::text as last_opened_at from customer_portals where company_id = $1 and contact_id = $2`, [companyId, contactId],
  )).rows[0];
  if (!r) return null;
  const token = decryptField(r.token_encrypted);
  return { url: token ? portalUrl(appUrl, token) : null, created_at: r.created_at, last_opened_at: r.last_opened_at };
}

/** makes the link, or a fresh one in place of the old */
export async function makePortal(db: Queryable, companyId: string, contactId: string, appUrl: string): Promise<string> {
  const c = await db.query(`select 1 from contacts where id = $1 and company_id = $2 and kind = 'customer'`, [contactId, companyId]);
  if (!c.rows.length) throw new UserError("That customer no longer exists");
  const token = newToken();
  const r = await db.query(
    `insert into customer_portals (company_id, contact_id, token_hash, token_encrypted) values ($1, $2, $3, $4)
     on conflict (contact_id) do update set token_hash = excluded.token_hash, token_encrypted = excluded.token_encrypted, created_at = now(), last_opened_at = null
     returning id`,
    [companyId, contactId, hashToken(token), canEncrypt() ? encryptField(token) : null],
  );
  if (!r.rows.length) throw new UserError("Only someone who can edit customers can make a portal link.");
  return portalUrl(appUrl, token);
}

export async function removePortal(db: Queryable, companyId: string, contactId: string) {
  await db.query(`delete from customer_portals where company_id = $1 and contact_id = $2`, [companyId, contactId]);
}

const escapeHtml = (x: string) => x.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export async function emailPortal(db: Queryable, companyId: string, contactId: string, raw: { to: string; message?: string }, opts: { appUrl: string; replyTo?: string | null; transport?: Transport; backoffMs?: number[] }) {
  const to = emailList.refine((l) => l.length > 0, "Enter the customer's email").parse(raw.to);
  const info = await getPortal(db, companyId, contactId, opts.appUrl);
  const url = info?.url ?? (await makePortal(db, companyId, contactId, opts.appUrl));
  const co = (await db.query<{ name: string; email: string | null }>(`select name, settings->>'email' as email from companies where id = $1`, [companyId])).rows[0];
  const style = await getDocStyle(db, companyId);
  const subject = `Your account with ${co.name}`;
  const note = raw.message?.trim();
  const text = [note, `See all your invoices from ${co.name}, pay any that are open, and download a statement:`, url, "Keep this link private: anyone with it can see your account.", co.name].filter(Boolean).join("\n\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:${BRAND_COLORS.ink}">`
    + (note ? `<p>${escapeHtml(note).replace(/\n/g, "<br>")}</p>` : "")
    + `<p>See all your invoices from ${escapeHtml(co.name)}, pay any that are open, and download a statement.</p>`
    + `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;border-radius:6px;background:${style.accent ?? BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};text-decoration:none;font-weight:600">Open your account</a></p>`
    + `<p style="color:${BRAND_COLORS.muted}">Keep this link private: anyone with it can see your account.<br>${escapeHtml(co.name)}</p></div>`;
  const msg = await db.query<{ id: string }>(
    `insert into email_messages (company_id, kind, to_emails, subject, idempotency_key) values ($1, 'portal', $2, $3, $4) returning id`,
    [companyId, to, subject, `portal:${contactId}:${Date.now()}`],
  );
  const d = await deliverEach(opts.transport ?? getTransport(), to, { subject, text, html, tag: "portal", replyTo: co.email || opts.replyTo || undefined, fromName: `${co.name} via ${APP_NAME}` }, opts.backoffMs);
  await recordDelivery(db, msg.rows[0].id, d);
  if (!d.delivered.length) throw new UserError("The email couldn't be sent. Try again in a minute.");
  return { to: d.delivered };
}

// ---------------------------------------------------------------------------------------------
// the customer's side (owner connection)
// ---------------------------------------------------------------------------------------------

export type PortalPayment = { id: string; txn_date: string; amount_cents: number };
export type PortalInvoice = {
  id: string; doc_number: string | null; txn_date: string; due_date: string | null; total_cents: number; balance_cents: number; overdue: boolean;
  /** paid in full, partly paid, not paid yet (overdue is shown on top of partly/not paid) */
  status: "paid" | "partial" | "unpaid";
  /** payments put toward it, each with a receipt the customer can download */
  payments: PortalPayment[];
};
export type PortalView = {
  company_id: string; contact_id: string; company: string; customer: string; today: string; logo_path: string | null;
  company_email: string | null; company_phone: string | null;
  open: PortalInvoice[]; paid: PortalInvoice[]; owed_cents: number; overdue_cents: number;
};

export async function portalByToken(base: Queryable, token: string, opts: { markOpened?: boolean } = {}): Promise<PortalView | null> {
  if (!looksLikeToken(token)) return null;
  const p = (await base.query<{ id: string; company_id: string; contact_id: string; company: string; customer: string; today: string; logo_path: string | null; company_email: string | null; company_phone: string | null }>(
    `select p.id, p.company_id, p.contact_id, co.name as company, c.display_name as customer, (now() at time zone co.timezone)::date::text as today,
            co.logo_path, co.settings->>'email' as company_email, co.settings->>'phone' as company_phone
       from customer_portals p join companies co on co.id = p.company_id join contacts c on c.id = p.contact_id
      where p.token_hash = $1 and c.is_active`, [hashToken(token)],
  )).rows[0];
  if (!p) return null;
  if (opts.markOpened) await base.query(`update customer_portals set last_opened_at = now() where id = $1`, [p.id]);
  const rows = (await base.query<{ id: string; doc_number: string | null; txn_date: string; due_date: string | null; total_cents: string; balance_cents: string }>(
    `select id, doc_number, txn_date::text as txn_date, due_date::text as due_date, total_cents::text as total_cents, balance_cents::text as balance_cents
       from transactions
      where company_id = $1 and contact_id = $2 and txn_type = 'invoice' and voided_at is null and status <> 'draft'
        and (balance_cents > 0 or txn_date > ($3::date - interval '18 months'))
      order by txn_date desc, doc_number desc limit 300`,
    [p.company_id, p.contact_id, p.today],
  )).rows;
  const pays = rows.length ? (await base.query<{ invoice_id: string; id: string; txn_date: string; amount_cents: string }>(
    `select l.to_transaction_id as invoice_id, pay.id, pay.txn_date::text as txn_date, l.amount_cents::text as amount_cents
       from transaction_links l join transactions pay on pay.id = l.from_transaction_id
      where l.company_id = $1 and l.link_type = 'payment_application' and pay.txn_type = 'payment' and pay.voided_at is null
        and pay.contact_id = $2 and l.to_transaction_id = any($3::uuid[])
      order by pay.txn_date, pay.created_at`,
    [p.company_id, p.contact_id, rows.map((r) => r.id)],
  )).rows : [];
  const invoices = rows.map((r): PortalInvoice => {
    const total = Number(r.total_cents), bal = Number(r.balance_cents);
    return {
      id: r.id, doc_number: r.doc_number, txn_date: r.txn_date, due_date: r.due_date, total_cents: total, balance_cents: bal,
      overdue: bal > 0 && !!r.due_date && r.due_date < p.today,
      status: bal === 0 ? "paid" : bal < total ? "partial" : "unpaid",
      payments: pays.filter((x) => x.invoice_id === r.id).map((x) => ({ id: x.id, txn_date: x.txn_date, amount_cents: Number(x.amount_cents) })),
    };
  });
  const open = invoices.filter((r) => r.balance_cents > 0).sort((a, b) => (a.due_date ?? a.txn_date).localeCompare(b.due_date ?? b.txn_date));
  return {
    ...p, open, paid: invoices.filter((r) => r.balance_cents === 0),
    owed_cents: open.reduce((s, r) => s + r.balance_cents, 0), overdue_cents: open.filter((r) => r.overdue).reduce((s, r) => s + r.balance_cents, 0),
  };
}

/** a fresh link to one of the portal customer's invoices, for the usual invoice page; null if it isn't theirs */
export async function portalInvoiceLink(base: Queryable, token: string, invoiceId: string): Promise<string | null> {
  const p = await portalByToken(base, token);
  if (!p || ![...p.open, ...p.paid].some((i) => i.id === invoiceId)) return null;
  // one live portal link per invoice is plenty
  await base.query(`delete from invoice_link_tokens where transaction_id = $1`, [invoiceId]);
  const t = newToken();
  await base.query(`insert into invoice_link_tokens (token_hash, company_id, transaction_id) values ($1, $2, $3)`, [hashToken(t), p.company_id, invoiceId]);
  return t;
}

/** a payment receipt the portal's customer may download: one of their own, not voided */
export async function portalPaymentOk(base: Queryable, p: PortalView, paymentId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return false;
  return (await base.query(`select 1 from transactions where id = $1 and company_id = $2 and contact_id = $3 and txn_type = 'payment' and voided_at is null`, [paymentId, p.company_id, p.contact_id])).rows.length > 0;
}
