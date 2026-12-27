"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { closePoll, markFeedbackRead, newFeedbackLink, openPoll, setFeedbackEnabled, turnOnFeedback, type pollInput } from "@/lib/services/feedback";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/feedback"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
export async function turnOnAction(): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return turnOnFeedback(db, companyId); });
}
export async function setEnabledAction(pageId: string, enabled: boolean): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setFeedbackEnabled(db, companyId, pageId, enabled); return undefined; });
}
export async function newLinkAction(pageId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await newFeedbackLink(db, companyId, pageId); return undefined; });
}
export async function openPollAction(input: z.input<typeof pollInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return openPoll(db, companyId, input); });
}
export async function closePollAction(pollId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await closePoll(db, companyId, pollId); return undefined; });
}
export async function markReadAction(ids: string[] | "all"): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await markFeedbackRead(db, companyId, ids === "all" ? "all" : ids.slice(0, 500)); return undefined; });
}
