"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { stockAlertsQuietly } from "@/lib/services/alerts";
import { finishCount, setCountLine, startCount, type lineInput } from "@/lib/services/stock-count";

const run = async <T,>(fn: () => Promise<T>, paths: string[] = []): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/stock"); revalidatePath("/stock/count"); for (const p of paths) revalidatePath(p); return { ok: true, data }; } catch (e) { return toResult(e); }
};

export async function startCountAction(locationId: string | null): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId, user } = await actionContext("write"); return startCount(db, companyId, user.id, locationId); });
}
export async function countLineAction(input: z.input<typeof lineInput>): Promise<ActionResult<{ expected: number; counted: number | null; diff: number }>> {
  return run(async () => {
    const { db, companyId, user } = await actionContext("write");
    const r = await setCountLine(db, companyId, user.id, input);
    after(async () => stockAlertsQuietly(await getBaseDb(), companyId));
    return r;
  });
}
export async function finishCountAction(countId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("write"); await finishCount(db, companyId, user.id, countId); return undefined; }, [`/stock/count/${countId}`]);
}
