import "server-only";
import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";
import { putFile, readFile, removeFile } from "@/lib/storage/files";
import { MAX_BYTES, UNSUPPORTED, sniff } from "@/lib/util/file-kind";

/**
 * S52 attachments: receipts, bills and contracts, kept with the transaction they belong to.
 * A file is checked by its first bytes, not by the name or the browser's claimed type, and the
 * stored type is the one we detected. 25 MB cap (the column's check constraint agrees).
 */
export { ACCEPT, MAX_BYTES, sniff } from "@/lib/util/file-kind";

/** keep a readable name; drop path parts, control characters and quotes */
export const cleanName = (n: string) => (n.split(/[\\/]/).pop() ?? "file").replace(/[\x00-\x1f\x7f"<>]/g, "").trim().slice(0, 200) || "file";

export type AttachmentRow = {
  id: string; file_name: string; mime_type: string; size_bytes: number; created_at: string; added_on: string;
  links: { transaction_id: string; txn_type: string; doc_number: string | null; txn_date: string }[];
};

export async function saveAttachment(db: Pick<Db, "transaction" | "query">, companyId: string, file: { name: string; bytes: Buffer }, transactionId: string | null): Promise<string> {
  if (file.bytes.length === 0) throw new UserError("That file is empty");
  if (file.bytes.length > MAX_BYTES) throw new UserError("That file is larger than 25 MB");
  const mime = sniff(file.name, file.bytes);
  if (!mime) throw new UserError(UNSUPPORTED);
  if (transactionId) {
    const t = await db.query(`select 1 from transactions where id = $1 and company_id = $2`, [transactionId, companyId]);
    if (!t.rows.length) throw new UserError("That transaction no longer exists");
  }
  const id = randomUUID();
  const storagePath = `${companyId}/${id}`;
  await putFile(storagePath, file.bytes, mime);
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `insert into attachments (id, company_id, storage_path, file_name, mime_type, size_bytes, source, uploaded_by) values ($1,$2,$3,$4,$5,$6,'upload',app_auth.uid())`,
        [id, companyId, storagePath, cleanName(file.name), mime, file.bytes.length],
      );
      if (transactionId) await tx.query(`insert into attachment_links (company_id, attachment_id, transaction_id) values ($1,$2,$3)`, [companyId, id, transactionId]);
    });
  } catch (e) {
    await removeFile(storagePath).catch(() => {});
    throw e;
  }
  return id;
}

export async function listAttachments(db: Queryable, companyId: string, opts: { transactionId?: string | null; unlinked?: boolean } = {}): Promise<AttachmentRow[]> {
  const r = await db.query<AttachmentRow>(
    `select a.id, a.file_name, a.mime_type, a.size_bytes, a.created_at::text as created_at, (a.created_at at time zone (select c.timezone from companies c where c.id = a.company_id))::date::text as added_on,
            coalesce(json_agg(json_build_object('transaction_id', t.id, 'txn_type', t.txn_type, 'doc_number', t.doc_number, 'txn_date', t.txn_date::text)) filter (where t.id is not null), '[]') as links
       from attachments a
       left join attachment_links l on l.attachment_id = a.id
       left join transactions t on t.id = l.transaction_id
      where a.company_id = $1
        and ($2::uuid is null or exists (select 1 from attachment_links x where x.attachment_id = a.id and x.transaction_id = $2))
        and (not $3 or not exists (select 1 from attachment_links x where x.attachment_id = a.id))
      group by a.id order by a.created_at desc, a.id limit 500`,
    [companyId, opts.transactionId ?? null, !!opts.unlinked],
  );
  return r.rows;
}

export async function linkAttachment(db: Queryable, companyId: string, attachmentId: string, transactionId: string) {
  const ok = await db.query(
    `select 1 from attachments a, transactions t where a.id = $2 and a.company_id = $1 and t.id = $3 and t.company_id = $1`,
    [companyId, attachmentId, transactionId],
  );
  if (!ok.rows.length) throw new UserError("That file or transaction no longer exists");
  await db.query(`insert into attachment_links (company_id, attachment_id, transaction_id) values ($1,$2,$3) on conflict do nothing`, [companyId, attachmentId, transactionId]);
}

export async function unlinkAttachment(db: Queryable, companyId: string, attachmentId: string, transactionId: string) {
  await db.query(`delete from attachment_links where company_id = $1 and attachment_id = $2 and transaction_id = $3`, [companyId, attachmentId, transactionId]);
}

export async function deleteAttachment(db: Queryable, companyId: string, id: string) {
  const r = await db.query<{ storage_path: string }>(`delete from attachments where id = $1 and company_id = $2 returning storage_path`, [id, companyId]);
  if (!r.rows.length) throw new UserError("That file no longer exists");
  await removeFile(r.rows[0].storage_path).catch(() => {}); // the row is gone; a leftover blob is swept by the cleanup job
}

/** the file for download, only if it's in these books (RLS agrees) */
export async function openAttachment(db: Queryable, companyId: string, id: string) {
  const r = await db.query<{ storage_path: string; file_name: string; mime_type: string }>(
    `select storage_path, file_name, mime_type from attachments where id = $1 and company_id = $2`,
    [id, companyId],
  );
  const a = r.rows[0];
  if (!a) return null;
  return { ...a, body: await readFile(a.storage_path) };
}
