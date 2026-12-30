"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";
import { addBoard, newBoardLink, removeBoard, removeBoardPhoto, setBoardPhoto, setSpecial, updateBoard, type boardInput, type specialInput } from "@/lib/services/menu-boards";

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
export async function setSpecialAction(boardId: string, input: z.input<typeof specialInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setSpecial(db, companyId, id(boardId), input); return undefined; });
}
export async function boardPhotoAction(boardId: string, form: FormData): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId } = await actionContext("write");
    const f = form.get("photo");
    if (!(f instanceof File)) throw new UserError("Choose a photo", "photo");
    await setBoardPhoto(db, companyId, id(boardId), new Uint8Array(await f.arrayBuffer()), f.name);
    return undefined;
  });
}
export async function removeBoardPhotoAction(boardId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeBoardPhoto(db, companyId, id(boardId)); return undefined; });
}
