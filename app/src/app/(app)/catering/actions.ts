"use server";
import { quoteLink, sendQuote, stopQuote } from "@/lib/services/catering-quotes";
import { appUrl } from "@/lib/auth/session";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { declineRequest, newFormLink, reopenRequest, saveBookedSettings, saveFormNote, setFormEnabled, turnOnForm } from "@/lib/services/catering-requests";
import { makeDepositInvoice, makeFinalInvoice, saveOrder, setOrderStatus, type orderInput } from "@/lib/services/catering";

export async function saveOrderAction(id: string | null, input: z.input<typeof orderInput>): Promise<ActionResult<string>> {
  try {
    const { db, companyId, user } = await actionContext("shop");
    const saved = await saveOrder(db, companyId, user.id, id, input);
    revalidatePath("/catering");
    return { ok: true, data: saved };
  } catch (e) { return toResult(e); }
}
export async function depositInvoiceAction(id: string): Promise<ActionResult<string>> {
  try {
    const { db, companyId, today } = await actionContext("write");
    const inv = await makeDepositInvoice(db, companyId, id, today);
    revalidatePath("/catering"); revalidatePath("/sales");
    return { ok: true, data: inv };
  } catch (e) { return toResult(e); }
}
export async function finalInvoiceAction(id: string): Promise<ActionResult<string>> {
  try {
    const { db, companyId, today } = await actionContext("write");
    const inv = await makeFinalInvoice(db, companyId, id, today);
    revalidatePath("/catering"); revalidatePath("/sales");
    return { ok: true, data: inv };
  } catch (e) { return toResult(e); }
}
export async function setStatusAction(id: string, status: "open" | "cancelled"): Promise<ActionResult<undefined>> {
  try {
    const { db, companyId } = await actionContext("shop");
    await setOrderStatus(db, companyId, id, status);
    revalidatePath("/catering");
    return { ok: true, data: undefined };
  } catch (e) { return toResult(e); }
}


const formRun = async (fn: (db: Awaited<ReturnType<typeof actionContext>>["db"], companyId: string) => Promise<void>, level: "write" | "shop" = "write"): Promise<ActionResult<undefined>> => {
  try {
    const { db, companyId } = await actionContext(level);
    await fn(db, companyId);
    revalidatePath("/catering"); revalidatePath("/catering/form");
    return { ok: true, data: undefined };
  } catch (e) { return toResult(e); }
};
export async function turnOnFormAction() { return formRun((db, co) => turnOnForm(db, co)); }
export async function setFormEnabledAction(enabled: boolean) { return formRun((db, co) => setFormEnabled(db, co, enabled)); }
export async function newFormLinkAction() { return formRun((db, co) => newFormLink(db, co)); }
export async function saveFormNoteAction(note: string) { return formRun((db, co) => saveFormNote(db, co, String(note).slice(0, 600))); }
export async function saveBookedAction(perDay: number, show: boolean) { return formRun((db, co) => saveBookedSettings(db, co, perDay, !!show)); }
export async function declineRequestAction(id: string) { return formRun((db, co) => declineRequest(db, co, id), "shop"); }
export async function reopenRequestAction(id: string) { return formRun((db, co) => reopenRequest(db, co, id), "shop"); }

// ── quotes ──
export async function quoteLinkAction(id: string): Promise<ActionResult<string>> {
  try { const { db, companyId } = await actionContext("write"); const t = await quoteLink(db, companyId, id); revalidatePath(`/catering/${id}`); return { ok: true, data: t }; } catch (e) { return toResult(e); }
}
export async function sendQuoteAction(id: string): Promise<ActionResult<string>> {
  try { const { db, companyId } = await actionContext("write"); const to = await sendQuote(db, companyId, id, appUrl()); revalidatePath(`/catering/${id}`); return { ok: true, data: to }; } catch (e) { return toResult(e); }
}
export async function stopQuoteAction(id: string): Promise<ActionResult<undefined>> {
  try { const { db, companyId } = await actionContext("write"); await stopQuote(db, companyId, id); revalidatePath(`/catering/${id}`); return { ok: true, data: undefined }; } catch (e) { return toResult(e); }
}
