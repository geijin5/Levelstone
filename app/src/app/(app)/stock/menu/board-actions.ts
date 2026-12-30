"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";
import { addBoard, newBoardLink, removeBoard, updateBoard, type boardInput } from "@/lib/services/menu-boards";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/stock/menu"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
const id = (v: string) => { if (!isUuid(v)) throw new UserError("That board is gone"); return v; };

export async function addBoardAction(input: z.input<typeof boardInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return addBoard(db, companyId, input); });
}
export async function updateBoardAction(boardId: string, input: z.input<typeof boardInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await updateBoard(db, companyId, id(boardId), input); return undefined; });
}
export async function newBoardLinkAction(boardId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await newBoardLink(db, companyId, id(boardId)); return undefined; });
}
export async function removeBoardAction(boardId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeBoard(db, companyId, id(boardId)); return undefined; });
}
