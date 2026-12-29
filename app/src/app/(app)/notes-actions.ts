"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";
import { addNote, deleteNote, setNoteDone, type noteInput } from "@/lib/services/shift-notes";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
const id = (v: string) => { if (!isUuid(v)) throw new UserError("That note is gone"); return v; };

export async function addNoteAction(input: z.input<typeof noteInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); return addNote(db, companyId, user, input); });
}
export async function setNoteDoneAction(noteId: string, done: boolean): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); await setNoteDone(db, companyId, user.id, id(noteId), done); return undefined; });
}
export async function deleteNoteAction(noteId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("shop"); await deleteNote(db, companyId, id(noteId)); return undefined; });
}
