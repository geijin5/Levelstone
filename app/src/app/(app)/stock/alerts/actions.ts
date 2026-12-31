"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { LIMITS, hit } from "@/lib/auth/rate-limit";
import { confirmSms, pushRegistered, removePushSubscription, removeSms, saveAlertPrefs, startSmsCheck, type TestResult, savePushSubscription, testAlert, vapidKeys, type prefsInput, type subscriptionInput } from "@/lib/services/alerts";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/stock/alerts"); return { ok: true, data }; } catch (e) { return toResult(e); }
};

export async function savePrefsAction(input: z.input<typeof prefsInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("self"); await saveAlertPrefs(db, companyId, user.id, input); return undefined; });
}
/** the public half of the server's push key, for the phone to subscribe with */
export async function pushKeyAction(): Promise<ActionResult<string>> {
  return run(async () => { await actionContext("self"); return (await vapidKeys(await getBaseDb())).publicKey; });
}
export async function subscribeAction(input: z.input<typeof subscriptionInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, user } = await actionContext("self"); await savePushSubscription(db, user.id, input); return undefined; });
}
export async function unsubscribeAction(endpoint: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db } = await actionContext("self"); await removePushSubscription(db, endpoint.slice(0, 1000)); return undefined; });
}
export async function testAlertAction(): Promise<ActionResult<TestResult>> {
  return run(async () => { const { companyId, user } = await actionContext("self"); return testAlert(await getBaseDb(), companyId, user.id); });
}
/** whether the server still has this phone; a phone it dropped is offered "Turn on" again */
export async function pushRegisteredAction(endpoint: string): Promise<ActionResult<boolean>> {
  try { const { db, user } = await actionContext("self"); return { ok: true, data: await pushRegistered(db, user.id, endpoint.slice(0, 1000)) }; } catch (e) { return toResult(e); }
}

/** texts a code to the number; five an hour */
export async function startSmsAction(phone: string): Promise<ActionResult<string>> {
  return run(async () => {
    const { companyId, user } = await actionContext("self");
    const base = await getBaseDb();
    await hit(base, LIMITS.smsCodePerUser(user.id));
    return startSmsCheck(base, companyId, user.id, String(phone).slice(0, 40));
  });
}
export async function confirmSmsAction(code: string): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId, user } = await actionContext("self");
    await hit(await getBaseDb(), LIMITS.smsTryPerUser(user.id));
    await confirmSms(db, companyId, user.id, String(code).slice(0, 20)); return undefined;
  });
}
export async function removeSmsAction(): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("self"); await removeSms(db, companyId, user.id); return undefined; });
}
