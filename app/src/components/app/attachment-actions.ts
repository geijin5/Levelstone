"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { deleteAttachment, linkAttachment, unlinkAttachment } from "@/lib/services/attachments";
import { toResult, type ActionResult } from "@/lib/actions/result";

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
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}
