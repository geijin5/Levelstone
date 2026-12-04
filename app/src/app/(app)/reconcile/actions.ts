"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { closingOverride } from "@/lib/services/accounting";
import { UserError } from "@/lib/services/lists";
import { discardReconciliation, editStatement, finishReconciliation, setCleared, startReconciliation, undoReconciliation } from "@/lib/services/reconcile";
import { toResult, type ActionResult } from "@/lib/actions/result";

export async function startAction(input: { accountId: string; statementEndDate: string; endingBalanceCents: number | null }): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await actionContext("write");
    if (input.endingBalanceCents == null) throw new UserError("Enter the ending balance from your statement", "endingBalanceCents");
    id = await startReconciliation(db, companyId, { ...input, endingBalanceCents: input.endingBalanceCents });
  } catch (e) {
    return toResult(e);
  }
  redirect(`/reconcile/${id}`);
}

export async function tickAction(id: string, ids: string[], on: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setCleared(db, companyId, id, ids, on);
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function editStatementAction(id: string, input: { statementEndDate: string; endingBalanceCents: number | null }): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    if (input.endingBalanceCents == null) throw new UserError("Enter the ending balance from your statement", "endingBalanceCents");
    await editStatement(db, companyId, id, { ...input, endingBalanceCents: input.endingBalanceCents });
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/reconcile/${id}`);
  return { ok: true };
}

export async function discardAction(id: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await discardReconciliation(db, companyId, id);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/reconcile");
  redirect("/reconcile?discarded=1");
}

export async function finishAction(id: string, adjust: boolean, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const c = await actionContext("write");
    const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
    await finishReconciliation(c.db, c.companyId, id, { adjust }, override);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/reconcile");
  redirect(`/reconcile/${id}/report?finished=1`);
}

/** undoing changes what earlier months said: admins and accountants only */
export async function undoAction(id: string): Promise<ActionResult> {
  try {
    const { db, companyId, company } = await actionContext("write");
    if (company.role !== "admin" && company.role !== "accountant") throw new UserError("Only an admin or your accountant can undo a reconciliation.");
    await undoReconciliation(db, companyId, id);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/reconcile");
  revalidatePath("/reconcile/history");
  return { ok: true };
}
