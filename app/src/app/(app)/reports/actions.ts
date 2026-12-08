"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { UserError } from "@/lib/services/lists";
import { resetPlLayout, savePlLayout } from "@/lib/services/pl-layout";

export type ActionResult = { ok: true } | { ok: false; message: string };

function toResult(e: unknown): ActionResult {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
  console.error(e);
  return { ok: false, message: "That didn’t save. It’s safe to try again." };
}

/** the company's profit and loss layout: anyone who can edit the books */
export async function savePlLayoutAction(layout: unknown): Promise<ActionResult> {
  try {
    const { db, companyId, user } = await actionContext("write");
    await savePlLayout(db, companyId, user.id, layout);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/reports/profit-and-loss");
  return { ok: true };
}

export async function resetPlLayoutAction(): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await resetPlLayout(db, companyId);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/reports/profit-and-loss");
  return { ok: true };
}
