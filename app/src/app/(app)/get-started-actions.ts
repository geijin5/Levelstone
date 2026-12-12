"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { hideGetStarted } from "@/lib/services/get-started";

export async function hideGetStartedAction(): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await hideGetStarted(db, companyId);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}
