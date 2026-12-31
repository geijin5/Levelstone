"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { savePaySettings, type payInput } from "@/lib/services/owner-pay";

export async function savePaySettingsAction(input: z.input<typeof payInput>): Promise<ActionResult<undefined>> {
  try {
    const { db, companyId } = await actionContext("write");
    await savePaySettings(db, companyId, input);
    revalidatePath("/reports/owner-pay");
    return { ok: true, data: undefined };
  } catch (e) { return toResult(e); }
}
