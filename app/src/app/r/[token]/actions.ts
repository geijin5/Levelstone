"use server";
import type { z } from "zod";
import { getBaseDb } from "@/lib/db/client";
import { clientIp } from "@/lib/auth/session";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { joinRewards, type joinInput } from "@/lib/services/rewards";

/** joining the rewards club. No sign-in: the sign-up link is the key */
export async function joinAction(input: z.input<typeof joinInput>): Promise<ActionResult<{ status: "joined"; code: string } | { status: "exists" } | { status: "ignored" }>> {
  try { return { ok: true, data: await joinRewards(await getBaseDb(), input, await clientIp()) }; } catch (e) { return toResult(e); }
}
