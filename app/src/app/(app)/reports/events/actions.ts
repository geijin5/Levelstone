"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";
import { copyToNextYear, removeEvent, saveEvent, type eventInput } from "@/lib/services/local-events";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/reports/events"); revalidatePath("/"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
const id = (v: string) => { if (!isUuid(v)) throw new UserError("That event is gone"); return v; };

export async function saveEventAction(eid: string | null, input: z.input<typeof eventInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveEvent(db, companyId, eid ? id(eid) : null, input); });
}
export async function removeEventAction(eid: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeEvent(db, companyId, id(eid)); return undefined; });
}
export async function copyEventAction(eid: string): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return copyToNextYear(db, companyId, id(eid)); });
}
