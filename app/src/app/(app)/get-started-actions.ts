"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { setGetStartedHidden } from "@/lib/services/get-started";

export async function setGetStartedHiddenAction(hidden: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setGetStartedHidden(db, companyId, hidden);
    revalidatePath("/");
    revalidatePath("/settings");
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}
