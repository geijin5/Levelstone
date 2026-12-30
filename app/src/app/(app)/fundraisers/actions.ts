"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";
import { removeFundraiser, saveFundraiser, setPaid, shareFundraiser, stopSharing, type fundraiserInput } from "@/lib/services/fundraisers";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/fundraisers", "layout"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
const id = (v: string) => { if (!isUuid(v)) throw new UserError("That fundraiser is gone"); return v; };

export async function saveFundraiserAction(fid: string | null, input: z.input<typeof fundraiserInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveFundraiser(db, companyId, fid ? id(fid) : null, input); });
}
export async function setPaidAction(fid: string, paid: { on: string; note?: string } | null): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setPaid(db, companyId, id(fid), paid); return undefined; });
}
export async function removeFundraiserAction(fid: string): Promise<ActionResult<undefined>> {
  const r = await run(async () => { const { db, companyId } = await actionContext("write"); await removeFundraiser(db, companyId, id(fid)); return undefined; });
  if (r.ok) redirect("/fundraisers");
  return r;
}
export async function shareFundraiserAction(fid: string, note?: string): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return shareFundraiser(db, companyId, id(fid), note); });
}
export async function stopSharingAction(fid: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await stopSharing(db, companyId, id(fid)); return undefined; });
}
