"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { addStarterTraining, removeTrainingItem, saveTrainingItem, signOffTraining, tickTraining, type trainingItemInput } from "@/lib/services/training";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/training"); revalidatePath("/"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
export async function tickAction(itemId: string, done: boolean): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("self"); await tickTraining(db, companyId, user.id, itemId, done); return undefined; });
}
export async function starterAction(): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return addStarterTraining(db, companyId); });
}
export async function saveItemAction(id: string | null, input: z.input<typeof trainingItemInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveTrainingItem(db, companyId, id, input); });
}
export async function removeItemAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeTrainingItem(db, companyId, id); return undefined; });
}
export async function signOffAction(userId: string): Promise<ActionResult<number>> {
  return run(async () => {
    const { db, companyId, user } = await actionContext("write");
    if (!isUuid(userId)) throw new UserError("That person no longer has access");
    return signOffTraining(db, companyId, user.id, userId);
  });
}
