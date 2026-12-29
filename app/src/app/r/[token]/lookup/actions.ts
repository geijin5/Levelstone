"use server";
import type { z } from "zod";
import { getBaseDb } from "@/lib/db/client";
import { clientIp } from "@/lib/auth/session";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { lookupCard, type lookupInput } from "@/lib/services/rewards-lookup";

/** "check your punches": emails the card to its member. No sign-in: the link is the key */
export async function lookupAction(input: z.input<typeof lookupInput>): Promise<ActionResult<{ status: "sent" | "ignored" }>> {
  try { return { ok: true, data: await lookupCard(await getBaseDb(), input, await clientIp()) }; } catch (e) { return toResult(e); }
}
