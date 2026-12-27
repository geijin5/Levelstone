"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { makeDepositInvoice, makeFinalInvoice, saveOrder, setOrderStatus, type orderInput } from "@/lib/services/catering";

export async function saveOrderAction(id: string | null, input: z.input<typeof orderInput>): Promise<ActionResult<string>> {
  try {
    const { db, companyId, user } = await actionContext("write");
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
    const { db, companyId } = await actionContext("write");
    await setOrderStatus(db, companyId, id, status);
    revalidatePath("/catering");
    return { ok: true, data: undefined };
  } catch (e) { return toResult(e); }
}
