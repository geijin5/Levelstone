"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { removePushSubscription, saveAlertPrefs, savePushSubscription, testAlert, vapidKeys, type prefsInput, type subscriptionInput } from "@/lib/services/alerts";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/stock/alerts"); return { ok: true, data }; } catch (e) { return toResult(e); }
};

export async function savePrefsAction(input: z.input<typeof prefsInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("read"); await saveAlertPrefs(db, companyId, user.id, input); return undefined; });
}
/** the public half of the server's push key, for the phone to subscribe with */
export async function pushKeyAction(): Promise<ActionResult<string>> {
  return run(async () => { await actionContext("read"); return (await vapidKeys(await getBaseDb())).publicKey; });
}
export async function subscribeAction(input: z.input<typeof subscriptionInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, user } = await actionContext("read"); await savePushSubscription(db, user.id, input); return undefined; });
}
export async function unsubscribeAction(endpoint: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db } = await actionContext("read"); await removePushSubscription(db, endpoint.slice(0, 1000)); return undefined; });
}
export async function testAlertAction(): Promise<ActionResult<{ emails: number; pushes: number; none: boolean }>> {
  return run(async () => { const { companyId, user } = await actionContext("read"); return testAlert(await getBaseDb(), companyId, user.id); });
}
