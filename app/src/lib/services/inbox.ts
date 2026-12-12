import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { BaseDb, Db, Queryable } from "@/lib/db/core";
import { parseMail } from "@/lib/email/mime";
import { UserError } from "./lists";
import { attachFiles, saveAttachment } from "./attachments";
import { createBill, createExpense } from "./purchases";

/**
 * Email in: each company has a private address. Forward a bill or receipt to it (or have a
 * vendor send there) and it lands in Expenses, Inbox with its attachments, a guessed vendor and
 * amount. Turning it into an expense or bill attaches the files; nothing posts until then.
 *
 * Mail arrives at /api/webhooks/inbound-email: Postmark's inbound JSON, or the email as it was sent
 * (from the scripts in deploy/google and deploy/cloudflare). The address's random part is the key, so only someone
 * who knows it can add to the inbox, and a day's mail is capped.
 */
export const INBOUND_DAILY_CAP = 200;
const MAX_FILES = 10;
/** a shared mailbox domain says nothing about which vendor sent it */
const PUBLIC_MAIL = ["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "msn.com", "comcast.net"];

export const inboundDomain = () => process.env.INBOUND_EMAIL_DOMAIN?.trim().toLowerCase() || null;

/**
 * Receiving through a mailbox you already have (deploy/google): with INBOUND_EMAIL_MAILBOX=you@shop.com the
 * company's address is you+<its random part>@shop.com, which Gmail delivers to you.
 */
function inboundMailbox(): { user: string; domain: string } | null {
  const m = process.env.INBOUND_EMAIL_MAILBOX?.trim().toLowerCase().match(/^([^@\s+]+)@([^@\s]+)$/);
  return m ? { user: m[1], domain: m[2] } : null;
}

/** the random part of an address, or null when it isn't one of ours */
function localPart(address: string): string | null {
  const [local, d] = address.split("@");
  const box = inboundMailbox(), domain = inboundDomain();
  if (box && d === box.domain && local.startsWith(`${box.user}+`)) return local.slice(box.user.length + 1);
  return !domain || d === domain ? local.split("+")[0] : null;
}

/** the company's address (made on first ask); null domain: no mail service is connected yet */
export async function inboundAddress(db: Queryable, companyId: string): Promise<{ local: string; address: string | null }> {
  let local = (await db.query<{ local_part: string }>(`select local_part from inbound_addresses where company_id = $1`, [companyId])).rows[0]?.local_part;
  if (!local) {
    const fresh = `b${randomBytes(8).toString("hex").slice(0, 11)}`;
    local = (await db.query<{ local_part: string }>(
      `insert into inbound_addresses (company_id, local_part) values ($1, $2) on conflict (company_id) do update set company_id = excluded.company_id returning local_part`,
      [companyId, fresh],
    )).rows[0]?.local_part;
    if (!local) throw new UserError("Only someone who can add expenses can set up email in.");
  }
  const box = inboundMailbox(), d = inboundDomain();
  return { local, address: box ? `${box.user}+${local}@${box.domain}` : d ? `${local}@${d}` : null };
}

export type InboundEmail = {
  to: string[]; from: string; fromName?: string | null; subject?: string | null; text?: string | null; messageId?: string | null;
  attachments: { name: string; contentType?: string; bytes: Buffer }[];
};

/** Postmark's inbound JSON → InboundEmail */
export function fromPostmark(j: Record<string, unknown>): InboundEmail {
  const list = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  const addrs = [
    ...list(j.ToFull).map((x) => String(x.Email ?? "")), ...list(j.CcFull).map((x) => String(x.Email ?? "")), ...list(j.BccFull).map((x) => String(x.Email ?? "")),
    String(j.OriginalRecipient ?? ""), ...String(j.To ?? "").split(","),
  ].map((s) => s.replace(/.*</, "").replace(/>.*/, "").trim().toLowerCase()).filter(Boolean);
  const from = (j.FromFull as Record<string, unknown> | undefined) ?? {};
  return {
    to: [...new Set(addrs)],
    from: String(from.Email ?? j.From ?? "").replace(/.*</, "").replace(/>.*/, "").trim().toLowerCase(),
    fromName: (from.Name as string) || null,
    subject: (j.Subject as string) ?? null,
    text: ((j.TextBody as string) || (j.StrippedTextReply as string) || "").slice(0, 20000) || null,
    messageId: (j.MessageID as string) ?? null,
    attachments: list(j.Attachments).map((a) => ({ name: String(a.Name ?? "file"), contentType: a.ContentType as string, bytes: Buffer.from(String(a.Content ?? ""), "base64") })),
  };
}

/** an email as it was sent → InboundEmail. `to` is the address it was delivered to, which the To line may not show. */
export function fromRawEmail(raw: Buffer, to: string): InboundEmail {
  const m = parseMail(raw);
  return {
    to: [to.trim().toLowerCase()],
    from: m.from.email,
    fromName: m.from.name,
    subject: m.subject,
    text: m.text?.slice(0, 20000) || null,
    // mail is sent again after a failed delivery, so every email needs an id to spot repeats by
    messageId: m.messageId?.slice(0, 500) ?? `sha256:${createHash("sha256").update(raw).digest("hex")}`,
    attachments: m.files.map((f) => ({ name: f.name, contentType: f.contentType, bytes: f.bytes })),
  };
}

/** "Total due: $1,234.56" → 123456. Prefers an amount next to total/amount due/balance, else the largest. */
export function guessAmount(text: string): number | null {
  const amounts: { cents: number; weight: number }[] = [];
  const re = /(total|amount due|balance due|amount|due|paid|charged)?[^$\d\n]{0,25}\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)/gi;
  for (const m of text.matchAll(re)) {
    const cents = Math.round(Number(m[2].replace(/,/g, "")) * 100);
    if (cents > 0 && cents < 1e11) amounts.push({ cents, weight: m[1] ? (/total|due/i.test(m[1]) ? 2 : 1) : 0 });
  }
  if (!amounts.length) return null;
  amounts.sort((a, b) => b.weight - a.weight || b.cents - a.cents);
  return amounts[0].cents;
}

/** a date in the text, as ISO: 2026-11-30, 11/30/2026, Nov 30, 2026 */
export function guessDate(text: string): string | null {
  const iso = text.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  if (iso) return iso[0];
  const us = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/);
  if (us && Number(us[1]) <= 12 && Number(us[2]) <= 31) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const w = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d\d)\b/i);
  if (w) return `${w[3]}-${String(months.indexOf(w[1].toLowerCase()) + 1).padStart(2, "0")}-${w[2].padStart(2, "0")}`;
  return null;
}

/** the webhook: file one email into its company's inbox. Returns what happened, for the log. */
export async function receiveEmail(base: BaseDb, mail: InboundEmail): Promise<{ status: "saved" | "duplicate" | "unknown_address" | "over_cap"; itemId?: string; files?: number }> {
  const locals = mail.to.map(localPart).filter((l): l is string => !!l);
  const co = locals.length
    ? (await base.query<{ company_id: string }>(`select company_id from inbound_addresses where local_part = any($1::text[]) limit 1`, [locals])).rows[0]
    : undefined;
  if (!co) return { status: "unknown_address" };
  const companyId = co.company_id;
  const today = (await base.query<{ n: number }>(`select count(*)::int as n from inbox_items where company_id = $1 and received_at > now() - interval '1 day'`, [companyId])).rows[0].n;
  if (today >= INBOUND_DAILY_CAP) return { status: "over_cap" };
  if (mail.messageId && (await base.query(`select 1 from inbox_items where company_id = $1 and message_id = $2`, [companyId, mail.messageId])).rows.length) return { status: "duplicate" };

  const files: string[] = [];
  for (const a of mail.attachments.slice(0, MAX_FILES)) {
    try {
      files.push(await saveAttachment(base, companyId, { name: a.name, bytes: a.bytes }, null, "email"));
    } catch { /* an unsupported or oversized file is left out; the email still lands */ }
  }
  const text = [mail.subject ?? "", mail.text ?? ""].join("\n");
  const vendor = (await base.query<{ id: string }>(
    `select id from contacts where company_id = $1 and kind = 'vendor' and is_active
        and ($2 = any(emails)
             or (split_part($2, '@', 2) <> '' and not (split_part($2, '@', 2) = any($4::text[]))
                 and exists (select 1 from unnest(emails) e where lower(split_part(e, '@', 2)) = split_part($2, '@', 2)))
             or ($3 <> '' and lower(display_name) = lower($3)))
      order by ($2 = any(emails)) desc limit 1`,
    [companyId, mail.from, mail.fromName ?? "", PUBLIC_MAIL],
  )).rows[0];
  const r = await base.query<{ id: string }>(
    `insert into inbox_items (company_id, message_id, from_email, from_name, subject, body_text, attachment_ids, amount_guess_cents, date_guess, vendor_guess_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (company_id, message_id) do nothing returning id`,
    [companyId, mail.messageId || null, mail.from || null, mail.fromName?.slice(0, 200) || null, mail.subject?.slice(0, 500) || null, mail.text?.slice(0, 20000) || null,
      files, guessAmount(text), guessDate(text), vendor?.id ?? null],
  );
  if (!r.rows.length) return { status: "duplicate" };
  return { status: "saved", itemId: r.rows[0].id, files: files.length };
}

export type InboxItem = {
  id: string; from_email: string | null; from_name: string | null; subject: string | null; body_text: string | null; received_at: string;
  amount_guess_cents: number | null; date_guess: string | null; vendor_guess_id: string | null; status: "new" | "done" | "dismissed"; transaction_id: string | null; txn_type: string | null;
  files: { id: string; file_name: string; mime_type: string }[];
};

export async function listInbox(db: Queryable, companyId: string, status: "new" | "done" | "dismissed" = "new"): Promise<InboxItem[]> {
  return (await db.query<InboxItem & { amount_guess_cents: string | null }>(
    `select i.id, i.from_email, i.from_name, i.subject, i.body_text, i.received_at::text as received_at, i.amount_guess_cents::text as amount_guess_cents,
            i.date_guess::text as date_guess, i.vendor_guess_id, i.status, i.transaction_id, t.txn_type,
            coalesce((select json_agg(json_build_object('id', a.id, 'file_name', a.file_name, 'mime_type', a.mime_type) order by a.created_at)
                        from attachments a where a.id = any(i.attachment_ids) and a.company_id = i.company_id), '[]') as files
       from inbox_items i left join transactions t on t.id = i.transaction_id
      where i.company_id = $1 and i.status = $2
      order by i.received_at desc limit 200`,
    [companyId, status],
  )).rows.map((r) => ({ ...r, amount_guess_cents: r.amount_guess_cents == null ? null : Number(r.amount_guess_cents) }));
}

export const inboxCount = async (db: Queryable, companyId: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from inbox_items where company_id = $1 and status = 'new'`, [companyId])).rows[0].n;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
export const inboxToTxnInput = z.object({
  kind: z.enum(["expense", "bill"]),
  vendorId: z.string().uuid().nullable().optional().transform((v) => v || null),
  txnDate: isoDate,
  dueDate: isoDate.nullable().optional(),
  paymentAccountId: z.string().uuid().nullable().optional(),
  accountId: z.string().uuid("Choose a category"),
  amountCents: z.number().int().positive("Enter the amount"),
  memo: z.string().trim().max(1000).nullable().optional(),
});

/** turns an inbox email into an expense (already paid) or a bill (to pay later), with its files attached */
export async function inboxToTransaction(db: Db, companyId: string, itemId: string, raw: z.input<typeof inboxToTxnInput>): Promise<{ id: string; kind: "expense" | "bill" }> {
  const input = inboxToTxnInput.parse(raw);
  const item = (await db.query<{ status: string; attachment_ids: string[]; subject: string | null }>(`select status, attachment_ids, subject from inbox_items where id = $1 and company_id = $2`, [itemId, companyId])).rows[0];
  if (!item) throw new UserError("That email is no longer in the inbox");
  if (item.status === "done") throw new UserError("That email was already added.");
  const memo = input.memo ?? (item.subject ? `Emailed: ${item.subject}`.slice(0, 1000) : null);
  const lines = [{ kind: "category" as const, accountId: input.accountId, amountCents: input.amountCents, description: memo }];
  let id: string;
  if (input.kind === "bill") {
    if (!input.vendorId) throw new UserError("Choose a vendor", "vendorId");
    id = await createBill(db, companyId, { vendorId: input.vendorId, txnDate: input.txnDate, dueDate: input.dueDate || input.txnDate, privateNote: memo, lines });
  } else {
    if (!input.paymentAccountId) throw new UserError("Choose what it was paid from", "paymentAccountId");
    id = await createExpense(db, companyId, { payeeId: input.vendorId, paymentAccountId: input.paymentAccountId, txnDate: input.txnDate, privateNote: memo, lines });
  }
  await attachFiles(db, companyId, item.attachment_ids, id);
  await db.query(`update inbox_items set status = 'done', transaction_id = $3 where id = $1 and company_id = $2`, [itemId, companyId, id]);
  return { id, kind: input.kind };
}

export async function setInboxStatus(db: Queryable, companyId: string, itemId: string, status: "new" | "dismissed") {
  const r = await db.query(`update inbox_items set status = $3 where id = $1 and company_id = $2 and status <> 'done' returning id`, [itemId, companyId, status]);
  if (!r.rows.length) throw new UserError("That email can't be changed");
}
