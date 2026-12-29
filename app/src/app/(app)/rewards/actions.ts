"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { companyToday } from "@/lib/services/company";
import { codeFromScan, findMembers, memberIdByCode, newSignupLink, punchCard, removeMember, saveProgram, setRewardsEnabled, turnOnRewards, undoLast, giveBirthdayTreat, giveFreeTreat, type MemberRow, type programInput } from "@/lib/services/rewards";
import { isUuid } from "@/lib/util/periods";
import { UserError } from "@/lib/services/lists";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/rewards", "layout"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
const id = (v: string) => { if (!isUuid(v)) throw new UserError("That card is no longer in the club"); return v; };

export async function turnOnRewardsAction(): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await turnOnRewards(db, companyId); return undefined; });
}
export async function saveProgramAction(input: z.input<typeof programInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await saveProgram(db, companyId, input); return undefined; });
}
export async function setRewardsEnabledAction(enabled: boolean): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setRewardsEnabled(db, companyId, enabled); return undefined; });
}
export async function newSignupLinkAction(): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await newSignupLink(db, companyId); return undefined; });
}
/** a scanned card: its member, to open */
export async function scanCardAction(text: string): Promise<ActionResult<string | null>> {
  try {
    const { db, companyId } = await actionContext("shop");
    const code = codeFromScan(text);
    return { ok: true, data: code ? await memberIdByCode(db, companyId, code) : null };
  } catch (e) { return toResult(e); }
}
export async function findMembersAction(q: string): Promise<ActionResult<MemberRow[]>> {
  try { const { db, companyId } = await actionContext("shop"); return { ok: true, data: await findMembers(db, companyId, q.slice(0, 80), 15) }; } catch (e) { return toResult(e); }
}
export async function punchAction(memberId: string, n: number, locationId: string | null): Promise<ActionResult<{ earned: number; punches: number; free_waiting: number }>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); return punchCard({ db, companyId, userId: user.id, locationId: locationId && isUuid(locationId) ? locationId : null }, id(memberId), n); });
}
export async function giveFreeAction(memberId: string, locationId: string | null): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); await giveFreeTreat({ db, companyId, userId: user.id, locationId: locationId && isUuid(locationId) ? locationId : null }, id(memberId)); return undefined; });
}
export async function giveBirthdayAction(memberId: string, locationId: string | null): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId, user, company } = await actionContext("shop");
    await giveBirthdayTreat({ db, companyId, userId: user.id, locationId: locationId && isUuid(locationId) ? locationId : null }, id(memberId), companyToday(company));
    return undefined;
  });
}
export async function undoAction(memberId: string): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); return undoLast({ db, companyId, userId: user.id }, id(memberId)); });
}
export async function removeMemberAction(memberId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeMember(db, companyId, id(memberId)); return undefined; });
}
