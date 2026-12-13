"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { UserError } from "@/lib/services/lists";
import { PostingError } from "@/lib/ledger/post";
import { inboundAddress, inboxToTransaction, receiveEmail, setInboxStatus, type inboxToTxnInput } from "@/lib/services/inbox";
import { attachInboxItem } from "@/lib/services/receipt-match";
import { txnHref } from "@/lib/util/txn-labels";
import type { z } from "zod";

type R<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };
function fail(e: unknown): R<never> {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof PostingError) return { ok: false, message: e.message };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
  console.error(e);
  return { ok: false, message: "That didn’t save. Try again." };
}

export async function addFromInbox(itemId: string, input: z.input<typeof inboxToTxnInput>): Promise<R<{ href: string }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const r = await inboxToTransaction(db, companyId, itemId, input);
    revalidatePath("/expenses/inbox");
    return { ok: true, data: { href: `/expenses/${r.kind === "bill" ? "bills" : "expenses"}/${r.id}` } };
  } catch (e) { return fail(e); }
}

/** the email is the receipt for something already in the books */
export async function attachFromInbox(itemId: string, transactionId: string): Promise<R<{ href: string; files: number }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const r = await attachInboxItem(db, companyId, itemId, transactionId);
    revalidatePath("/expenses/inbox");
    return { ok: true, data: { href: txnHref(r.txn_type, r.id), files: r.files } };
  } catch (e) { return fail(e); }
}

export async function inboxStatusAction(itemId: string, status: "new" | "dismissed"): Promise<R> {
  try {
    const { db, companyId } = await actionContext("write");
    await setInboxStatus(db, companyId, itemId, status);
    revalidatePath("/expenses/inbox");
    return { ok: true };
  } catch (e) { return fail(e); }
}

/** development only: drop a test email into this company's inbox, as if it came from the mail service */
export async function testEmailAction(form: FormData): Promise<R> {
  try {
    if (process.env.NODE_ENV === "production") throw new UserError("Test emails are for development only.");
    const { db, companyId } = await actionContext("write");
    const { local } = await inboundAddress(db, companyId);
    const file = form.get("file");
    const attachments = file instanceof File && file.size > 0 ? [{ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }] : [];
    await receiveEmail(await getBaseDb(), {
      to: [`${local}@${process.env.INBOUND_EMAIL_DOMAIN || "inbound.test"}`], from: String(form.get("from") || "billing@vendor.test").toLowerCase(), fromName: null,
      subject: String(form.get("subject") || "Your receipt"), text: String(form.get("body") || ""), messageId: `test-${Date.now()}`, attachments,
    });
    revalidatePath("/expenses/inbox");
    return { ok: true };
  } catch (e) { return fail(e); }
}
