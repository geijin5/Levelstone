import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db, Queryable } from "@/lib/db/core";
import { UserError } from "./lists";
import { peekFile, putFile, readFile, removeFile, signUpload, writeLocal } from "@/lib/storage/files";
import { MAX_BYTES, UNSUPPORTED, sniff } from "@/lib/util/file-kind";

/**
 * S52 attachments: receipts, bills and contracts, kept with the transaction they belong to.
 * A file is checked by its first bytes, not by the name or the browser's claimed type, and the
 * stored type is the one we detected. 25 MB cap (the column's check constraint agrees).
 */
export { ACCEPT, MAX_BYTES, sniff } from "@/lib/util/file-kind";

/** keep a readable name; drop path parts, control characters and quotes */
/** A file's own name, without folders or control characters, at most 200 characters. A longer
 * name is cut before its extension, so it still opens as what it is (BUG-034). */
export const cleanName = (n: string) => {
  const name = (n.split(/[\\/]/).pop() ?? "").replace(/[\x00-\x1f\x7f"<>]/g, "").trim() || "file";
  if (name.length <= 200) return name;
  const ext = name.match(/\.[A-Za-z0-9]{1,10}$/)?.[0] ?? "";
  return name.slice(0, 200 - ext.length).trimEnd() + ext;
};

export type AttachmentRow = {
  id: string; file_name: string; mime_type: string; size_bytes: number; created_at: string; added_on: string;
  links: { transaction_id: string; txn_type: string; doc_number: string | null; txn_date: string }[];
};

export async function saveAttachment(db: Pick<Db, "transaction" | "query">, companyId: string, file: { name: string; bytes: Buffer }, transactionId: string | null, source: "upload" | "email" | "mobile" = "upload"): Promise<string> {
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
        `insert into attachments (id, company_id, storage_path, file_name, mime_type, size_bytes, source, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,app_auth.uid())`,
        [id, companyId, storagePath, cleanName(file.name), mime, file.bytes.length, source],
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
      where a.company_id = $1 and a.upload_status = 'ready'
        and ($2::uuid is null or exists (select 1 from attachment_links x where x.attachment_id = a.id and x.transaction_id = $2))
        and (not $3 or not exists (select 1 from attachment_links x where x.attachment_id = a.id))
      group by a.id order by a.created_at desc, a.id limit 500`,
    [companyId, opts.transactionId ?? null, !!opts.unlinked],
  );
  return r.rows;
}

export async function linkAttachment(db: Queryable, companyId: string, attachmentId: string, transactionId: string) {
  const ok = await db.query(
    `select 1 from attachments a, transactions t where a.id = $2 and a.company_id = $1 and a.upload_status = 'ready' and t.id = $3 and t.company_id = $1`,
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
    `select storage_path, file_name, mime_type from attachments where id = $1 and company_id = $2 and upload_status = 'ready'`,
    [id, companyId],
  );
  const a = r.rows[0];
  if (!a) return null;
  return { ...a, body: await readFile(a.storage_path) };
}

// ---------------------------------------------------------------------------
// direct uploads: start, the browser sends the bytes to storage, finish
// ---------------------------------------------------------------------------

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/**
 * Step 1: a pending row and somewhere to send the bytes. The declared size is checked here and the
 * real one at finish, so a file over 25 MB is refused before it's sent and again if it lied.
 */
export async function startUpload(db: Queryable, companyId: string, raw: { name: string; size: number; transactionId?: string | null }) {
  const size = Number(raw.size);
  if (!Number.isFinite(size) || !Number.isInteger(size) || size < 0) throw new UserError("Choose a file");
  if (size === 0) throw new UserError("That file is empty");
  if (size > MAX_BYTES) throw new UserError("That file is larger than 25 MB"); // BUG-035: a huge size is too large, not "empty"
  if (raw.transactionId) {
    const t = await db.query(`select 1 from transactions where id = $1 and company_id = $2`, [raw.transactionId, companyId]);
    if (!t.rows.length) throw new UserError("That transaction no longer exists");
  }
  const id = randomUUID();
  const token = randomBytes(24).toString("base64url");
  const storagePath = `${companyId}/${id}`;
  await db.query(
    `insert into attachments (id, company_id, storage_path, file_name, mime_type, size_bytes, source, uploaded_by, upload_status, upload_token_hash)
     values ($1,$2,$3,$4,'application/octet-stream',$5,'upload',app_auth.uid(),'pending',$6)`,
    [id, companyId, storagePath, cleanName(raw.name), size, hashToken(token)],
  );
  const upload = await signUpload(storagePath, `/api/attachments/${id}/upload?token=${token}`);
  return { id, upload };
}

/**
 * Local folder only (development and tests): the bytes for a pending upload, checked against its
 * one-time token and its declared size. Runs with the owner connection: the token is the permission.
 */
export async function acceptLocalUpload(base: Queryable, id: string, token: string, body: ReadableStream<Uint8Array>): Promise<void> {
  const r = await base.query<{ storage_path: string; size_bytes: number }>(
    `select storage_path, size_bytes from attachments where id = $1 and upload_status = 'pending' and upload_token_hash = $2`,
    [id, hashToken(token)],
  );
  const a = r.rows[0];
  if (!a) throw new UserError("That upload has expired. Try again.");
  try {
    await writeLocal(a.storage_path, body, Math.min(Number(a.size_bytes), MAX_BYTES));
  } catch (e) {
    if (String((e as Error)?.message).includes("too large")) throw new UserError("That file is bigger than it said it was");
    if ((e as NodeJS.ErrnoException)?.code === "EEXIST") throw new UserError("That file was already sent");
    throw e;
  }
}

/**
 * Step 3: look at what arrived. It must be there, at most 25 MB, and a kind we keep (by its first
 * bytes, as with every upload); otherwise it's deleted. Then it's ready, and linked if asked.
 */
export async function finishUpload(db: Pick<Db, "transaction" | "query">, companyId: string, id: string, transactionId: string | null): Promise<string> {
  const r = await db.query<{ storage_path: string; file_name: string }>(
    `select storage_path, file_name from attachments where id = $1 and company_id = $2 and upload_status = 'pending'`,
    [id, companyId],
  );
  const a = r.rows[0];
  if (!a) throw new UserError("That upload has expired. Try again.");
  const got = await peekFile(a.storage_path);
  if (!got || got.size === 0) throw new UserError("The file didn't arrive. Try again.");
  const drop = async (message: string): Promise<never> => {
    await removeFile(a.storage_path).catch(() => {});
    await db.query(`delete from attachments where id = $1 and company_id = $2`, [id, companyId]);
    throw new UserError(message);
  };
  if (got.size > MAX_BYTES) await drop("That file is larger than 25 MB");
  const mime = sniff(a.file_name, got.head);
  if (!mime) await drop(UNSUPPORTED);
  if (transactionId) {
    const t = await db.query(`select 1 from transactions where id = $1 and company_id = $2`, [transactionId, companyId]);
    if (!t.rows.length) throw new UserError("That transaction no longer exists");
  }
  await db.transaction(async (tx) => {
    await tx.query(
      `update attachments set upload_status = 'ready', upload_token_hash = null, mime_type = $3, size_bytes = $4 where id = $1 and company_id = $2`,
      [id, companyId, mime, got.size],
    );
    if (transactionId) await tx.query(`insert into attachment_links (company_id, attachment_id, transaction_id) values ($1,$2,$3) on conflict do nothing`, [companyId, id, transactionId]);
  });
  return id;
}

/**
 * Files added to a form before it was saved, attached to what the form saved. A file deleted in
 * the meantime is skipped (it's no longer anyone's to attach); the save itself already happened.
 */
export async function attachFiles(db: Queryable, companyId: string, ids: string[] | null | undefined, transactionId: string): Promise<number> {
  const want = [...new Set((ids ?? []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 50);
  if (!want.length) return 0;
  const r = await db.query(
    `insert into attachment_links (company_id, attachment_id, transaction_id)
     select $1, a.id, $3 from attachments a
      where a.company_id = $1 and a.id = any($2::uuid[]) and a.upload_status = 'ready'
        and exists (select 1 from transactions t where t.id = $3 and t.company_id = $1)
     on conflict do nothing returning 1`,
    [companyId, want, transactionId],
  );
  return r.rows.length;
}

/** daily cleanup: uploads started more than a day ago and never finished */
export async function sweepPendingUploads(base: Queryable): Promise<number> {
  const r = await base.query<{ storage_path: string }>(
    `delete from attachments where upload_status = 'pending' and created_at < now() - interval '1 day' returning storage_path`,
  );
  for (const x of r.rows) await removeFile(x.storage_path).catch(() => {});
  return r.rows.length;
}
