"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { closingOverride } from "@/lib/services/accounting";
import { moveLines, previewMove, recordTransfers, removeDuplicates, type MovePreview } from "@/lib/services/bank-cleanup";
import { toResult, type ActionResult } from "@/lib/actions/result";

async function writeCtx(closingPassword?: string | null) {
  const c = await actionContext("write");
  const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
  return { ...c, override };
}
const done = () => {
  revalidatePath("/banking");
  revalidatePath("/banking/cleanup");
};

export async function removeDuplicatesAction(ids: string[], closingPassword?: string | null): Promise<ActionResult<{ removed: number; reopened: number }>> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    const r = await removeDuplicates(db, companyId, ids, override);
    done();
    return { ok: true, data: r };
  } catch (e) {
    return toResult(e);
  }
}

type MoveArgs = { fromAccountId: string; toAccountId: string; importJobId: string };

export async function previewMoveAction(input: MoveArgs): Promise<ActionResult<MovePreview>> {
  try {
    const { db, companyId } = await actionContext("write");
    return { ok: true, data: await previewMove(db, companyId, input) };
  } catch (e) {
    return toResult(e);
  }
}

export async function moveLinesAction(input: MoveArgs, closingPassword?: string | null): Promise<ActionResult<{ moved: number; alreadyThere: number }>> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    const r = await moveLines(db, companyId, input, override);
    done();
    return { ok: true, data: { moved: r.moved, alreadyThere: r.alreadyThere } };
  } catch (e) {
    return toResult(e);
  }
}

export async function recordTransfersAction(pairs: { lineId: string; otherLineId: string }[], closingPassword?: string | null): Promise<ActionResult<{ recorded: number }>> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    const r = await recordTransfers(db, companyId, pairs, override);
    done();
    return { ok: true, data: r };
  } catch (e) {
    return toResult(e);
  }
}
