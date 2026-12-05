import "server-only";
import type { Queryable } from "@/lib/db/core";
import { attachFiles } from "@/lib/services/attachments";

/**
 * Files added to a form before it was saved go onto what it saved. The save has already happened,
 * so a failure here is logged, not shown as the save failing: the files stay under Attachments.
 */
export async function linkFormFiles(db: Queryable, companyId: string, files: string[] | null | undefined, transactionId: string) {
  if (!files?.length) return;
  try {
    await attachFiles(db, companyId, files, transactionId);
  } catch (e) {
    console.error("attaching form files failed", e);
  }
}
