"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { clearFeature, setFeature, type featureInput } from "@/lib/services/stock-menu";

export async function setFeatureAction(input: z.input<typeof featureInput>): Promise<ActionResult<undefined>> {
  try { const { db, companyId, today } = await actionContext("write"); await setFeature(db, companyId, input, today); revalidatePath("/stock/menu"); return { ok: true, data: undefined }; } catch (e) { return toResult(e); }
}
export async function clearFeatureAction(): Promise<ActionResult<undefined>> {
  try { const { db, companyId } = await actionContext("write"); await clearFeature(db, companyId); revalidatePath("/stock/menu"); return { ok: true, data: undefined }; } catch (e) { return toResult(e); }
}
