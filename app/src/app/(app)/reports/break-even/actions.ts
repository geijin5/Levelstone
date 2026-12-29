"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { removeFixedCost, saveFixedCost, savePlanSettings, saveSeason, type fixedCostInput, type planSettingsInput, type seasonInput } from "@/lib/services/money-plans";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/reports/break-even"); revalidatePath("/reports/off-season"); revalidatePath("/"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
export async function saveFixedCostAction(id: string | null, input: z.input<typeof fixedCostInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveFixedCost(db, companyId, id, input); });
}
export async function removeFixedCostAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeFixedCost(db, companyId, id); return undefined; });
}
export async function saveSeasonAction(locationId: string, input: z.input<typeof seasonInput>): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId } = await actionContext("write");
    if (!isUuid(locationId)) throw new UserError("That shop is no longer there");
    await saveSeason(db, companyId, locationId, input); return undefined;
  });
}
export async function savePlanSettingsAction(input: z.input<typeof planSettingsInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await savePlanSettings(db, companyId, input); return undefined; });
}
