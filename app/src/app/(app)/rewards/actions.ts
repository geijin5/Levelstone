"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { pushMemberToSquare } from "@/lib/services/rewards-square";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { companyToday } from "@/lib/services/company";
import { codeFromScan, findMembers, memberIdByCode, newSignupLink, punchCard, removeMember, saveProgram, setRewardsEnabled, turnOnRewards, undoLast, giveBirthdayTreat, giveFreeTreat, setMemberPhone, type MemberRow, type programInput } from "@/lib/services/rewards";
import { isUuid } from "@/lib/util/periods";
import { sendMissYou, type missYouInput } from "@/lib/services/rewards-insights";
import { UserError } from "@/lib/services/lists";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/rewards", "layout"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
/** after the answer has gone back: the member's Square profile shows the change */
const squareLater = (companyId: string, memberId: string) => after(async () => pushMemberToSquare(await getBaseDb(), companyId, memberId));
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
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); const r = await punchCard({ db, companyId, userId: user.id, locationId: locationId && isUuid(locationId) ? locationId : null }, id(memberId), n); squareLater(companyId, memberId); return r; });
}
export async function giveFreeAction(memberId: string, locationId: string | null): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); await giveFreeTreat({ db, companyId, userId: user.id, locationId: locationId && isUuid(locationId) ? locationId : null }, id(memberId)); squareLater(companyId, memberId); return undefined; });
}
export async function giveBirthdayAction(memberId: string, locationId: string | null): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId, user, company } = await actionContext("shop");
    await giveBirthdayTreat({ db, companyId, userId: user.id, locationId: locationId && isUuid(locationId) ? locationId : null }, id(memberId), companyToday(company));
    squareLater(companyId, memberId);
    return undefined;
  });
}
export async function undoAction(memberId: string): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId, user } = await actionContext("shop"); const k = await undoLast({ db, companyId, userId: user.id }, id(memberId)); squareLater(companyId, memberId); return k; });
}
export async function removeMemberAction(memberId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeMember(db, companyId, id(memberId)); return undefined; });
}
export async function setPhoneAction(memberId: string, phone: string): Promise<ActionResult<string | null>> {
  return run(async () => { const { db, companyId } = await actionContext("shop"); const r = await setMemberPhone(db, companyId, id(memberId), phone.slice(0, 30)); squareLater(companyId, memberId); return r; });
}
export async function setRewardsSquareAction(on: boolean): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId } = await actionContext("write");
    await db.query(`update rewards_programs set square_enabled = $2 where company_id = $1`, [companyId, on]);
    return undefined;
  });
}
export async function setRewardsAutoJoinAction(on: boolean): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId } = await actionContext("write");
    // only sales from when it's switched on: never the months of sales already read
    await db.query(`update rewards_programs set square_auto_join = $2, square_auto_join_since = case when $2 then coalesce(case when square_auto_join then square_auto_join_since end, now()) end where company_id = $1`, [companyId, on]);
    return undefined;
  });
}
export async function sendMissYouAction(input: z.input<typeof missYouInput>): Promise<ActionResult<{ sent: number; skipped: number }>> {
  return run(async () => {
    const { db, companyId, company } = await actionContext("write");
    return sendMissYou(db, await getBaseDb(), companyId, companyToday(company), input);
  });
}
