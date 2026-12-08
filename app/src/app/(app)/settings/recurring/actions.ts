"use server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { UserError } from "@/lib/services/lists";
import { createRecurring, deleteRecurring, setRecurringActive, updateRecurring, type ScheduleInput } from "@/lib/services/recurring";

export type ActionResult = { ok: true } | { ok: false; message: string; field?: string };

function fail(e: unknown): ActionResult {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
  console.error(e);
  return { ok: false, message: "That didn’t save. It’s safe to try again." };
}

export async function saveRecurring(input: ScheduleInput & { from?: string; id?: string }): Promise<ActionResult> {
  try {
    const { db, companyId, user, today } = await actionContext("write");
    if (input.id) await updateRecurring(db, companyId, input.id, input, today);
    else if (input.from) await createRecurring(db, companyId, user.id, input.from, input, today);
    else throw new UserError("Choose an invoice, expense or bill to repeat");
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/settings/recurring");
  redirect("/settings/recurring?saved=1");
}

export async function pauseRecurring(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId, today } = await actionContext("write");
    await setRecurringActive(db, companyId, id, active, today);
    revalidatePath("/settings/recurring");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function removeRecurring(id: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await deleteRecurring(db, companyId, id);
    revalidatePath("/settings/recurring");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
