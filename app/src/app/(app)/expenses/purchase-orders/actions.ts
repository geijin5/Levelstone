"use server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { UserError } from "@/lib/services/lists";
import { closePurchaseOrder, createPurchaseOrder, receivePurchaseOrder, sendPurchaseOrder, type PoInput } from "@/lib/services/purchase-orders";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };

function fail(e: unknown, fallback: string): ActionResult<never> {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
  console.error(e);
  return { ok: false, message: fallback };
}

export async function createPoAction(input: PoInput): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await actionContext("write");
    id = await createPurchaseOrder(db, companyId, input);
    revalidatePath("/expenses/purchase-orders");
  } catch (e) { return fail(e, "The order wasn’t saved. Try again."); }
  redirect(`/expenses/purchase-orders/${id}?saved=1`);
}

export async function emailPoAction(id: string, input: { to: string; message?: string }): Promise<ActionResult<{ to: string[] }>> {
  try {
    const { db, companyId, user } = await actionContext("write");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const r = await sendPurchaseOrder(db, companyId, id, input, { replyTo: user.email });
    revalidatePath(`/expenses/purchase-orders/${id}`);
    return { ok: true, data: { to: r.to } };
  } catch (e) { return fail(e, "The order couldn’t be sent. Try again in a minute."); }
}

export async function receivePoAction(id: string, date: string): Promise<ActionResult> {
  let bill: string;
  try {
    const { db, companyId } = await actionContext("write");
    bill = await receivePurchaseOrder(db, companyId, id, date);
    revalidatePath("/expenses/purchase-orders");
  } catch (e) { return fail(e, "The bill wasn’t made. Try again."); }
  redirect(`/expenses/bills/${bill}?saved=1`);
}

export async function closePoAction(id: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await closePurchaseOrder(db, companyId, id);
    revalidatePath("/expenses/purchase-orders");
    revalidatePath(`/expenses/purchase-orders/${id}`);
    return { ok: true };
  } catch (e) { return fail(e, "That didn’t work. Try again."); }
}
