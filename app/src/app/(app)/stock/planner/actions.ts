"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { addPlan, copyLastYear, removePlan, type planInput } from "@/lib/services/flavor-plans";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/stock/planner"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
export async function addPlanAction(input: z.input<typeof planInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return addPlan(db, companyId, input); });
}
export async function removePlanAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removePlan(db, companyId, id); return undefined; });
}
export async function copyLastYearAction(month: string): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return copyLastYear(db, companyId, month); });
}
