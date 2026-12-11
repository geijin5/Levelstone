"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { deleteAttachment, linkAttachment, unlinkAttachment } from "@/lib/services/attachments";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { searchBooks, type SearchHit } from "@/lib/services/search";

export async function removeAttachmentFrom(attachmentId: string, transactionId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await unlinkAttachment(db, companyId, attachmentId, transactionId);
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function deleteAttachmentAction(attachmentId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await deleteAttachment(db, companyId, attachmentId);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings/lists/attachments");
  return { ok: true };
}

export async function linkAttachmentAction(attachmentId: string, transactionId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await linkAttachment(db, companyId, attachmentId, transactionId);
    revalidatePath("/settings/lists/attachments");
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

/** transactions matching a name, number, memo or amount, to attach a file to */
export async function findTransactionsAction(q: string): Promise<ActionResult<{ hits: SearchHit[]; more: boolean }>> {
  try {
    const { db, companyId } = await actionContext("write");
    if (q.trim().length < 2) return { ok: true, data: { hits: [], more: false } };
    const g = (await searchBooks(db, companyId, q)).find((x) => x.key === "transactions")!;
    return { ok: true, data: { hits: g.hits.slice(0, 10), more: g.more || g.hits.length > 10 } };
  } catch (e) {
    return toResult(e);
  }
}
