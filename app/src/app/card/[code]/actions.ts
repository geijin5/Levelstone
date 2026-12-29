"use server";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { stopRewardsEmails } from "@/lib/services/rewards";

/** the customer stops all emails from the club. The card's link is the key */
export async function stopEmailsAction(code: string): Promise<ActionResult<undefined>> {
  try { await stopRewardsEmails(await getBaseDb(), code); return { ok: true, data: undefined }; } catch (e) { return toResult(e); }
}
