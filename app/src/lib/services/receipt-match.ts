import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { attachFiles } from "./attachments";
import { UserError } from "./lists";

/**
 * A receipt for something already in the books. The bank line often gets there first: it's filed as
 * an expense, then the receipt turns up by email or photo. Adding it as a new expense would count the
 * money twice, so the inbox and Snap a receipt look for it first and offer to attach the receipt.
 */
export type ReceiptMatch = {
  id: string; txn_type: "expense" | "check" | "cc_charge" | "bill"; txn_date: string; total_cents: number;
  payee: string | null; account: string | null; category: string | null; has_files: boolean;
};

/** a card charge can reach the bank several days after the receipt's date, rarely before it */
const DAYS_AFTER = 14, DAYS_BEFORE = 5;
const TYPES = `('expense','check','cc_charge','bill')`;

export const receiptMatchInput = z.object({
  amountCents: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  vendorId: z.string().uuid().nullable().optional(),
});

/** expenses and bills of exactly this amount around this date, likeliest first */
export async function findReceiptMatches(db: Queryable, companyId: string, raw: z.input<typeof receiptMatchInput>): Promise<ReceiptMatch[]> {
  const input = receiptMatchInput.safeParse(raw);
  if (!input.success) return [];
  const { amountCents, date, vendorId } = input.data;
  const r = await db.query<Omit<ReceiptMatch, "total_cents"> & { total_cents: string }>(
    `select t.id, t.txn_type, t.txn_date::text as txn_date, t.total_cents::text as total_cents, c.display_name as payee, a.name as account,
            (select string_agg(distinct la.name, ', ') from transaction_lines l join accounts la on la.id = l.account_id where l.transaction_id = t.id) as category,
            exists (select 1 from attachment_links x where x.transaction_id = t.id) as has_files
       from transactions t
       left join contacts c on c.id = t.contact_id
       left join accounts a on a.id = t.account_id and t.txn_type <> 'bill'
      where t.company_id = $1 and t.txn_type in ${TYPES} and t.voided_at is null and t.total_cents = $2
        and t.txn_date between $3::date - ${DAYS_BEFORE} and $3::date + ${DAYS_AFTER}
      order by has_files, (t.contact_id is not distinct from $4::uuid) desc, abs(t.txn_date - $3::date), t.created_at desc
      limit 5`,
    [companyId, amountCents, date, vendorId ?? null],
  );
  return r.rows.map((x) => ({ ...x, total_cents: Number(x.total_cents) }));
}

async function checkTarget(db: Queryable, companyId: string, transactionId: string): Promise<{ id: string; txn_type: string }> {
  const t = (await db.query<{ id: string; txn_type: string }>(
    `select id, txn_type from transactions where id = $1 and company_id = $2 and txn_type in ${TYPES} and voided_at is null`, [transactionId, companyId])).rows[0];
  if (!t) throw new UserError("That expense is no longer in the books. Check the list again.");
  return t;
}

/** files a receipt's photo or PDF with an expense that's already there */
export async function attachReceipt(db: Db, companyId: string, transactionId: string, fileIds: string[]): Promise<{ id: string; txn_type: string }> {
  return db.transaction(async (tx) => {
    const t = await checkTarget(tx, companyId, transactionId);
    if (!(await attachFiles(tx, companyId, fileIds, t.id))) throw new UserError("Take a photo of the receipt, or choose a file, first");
    return t;
  });
}

/** the email is the receipt for this expense: file what came with it there, and mark it done */
export async function attachInboxItem(db: Db, companyId: string, itemId: string, transactionId: string): Promise<{ id: string; txn_type: string; files: number }> {
  return db.transaction(async (tx) => {
    const t = await checkTarget(tx, companyId, transactionId);
    const item = (await tx.query<{ attachment_ids: string[] }>(
      `update inbox_items set status = 'done', transaction_id = $3 where id = $1 and company_id = $2 and status = 'new' returning attachment_ids`, [itemId, companyId, t.id])).rows[0];
    if (!item) throw new UserError("That email is no longer waiting in the inbox");
    return { ...t, files: await attachFiles(tx, companyId, item.attachment_ids, t.id) };
  });
}
