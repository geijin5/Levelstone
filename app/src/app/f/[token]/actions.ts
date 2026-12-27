"use server";
import { getBaseDb } from "@/lib/db/client";
import { clientIp } from "@/lib/auth/session";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { submitFeedback, type submitInput } from "@/lib/services/feedback";
import type { z } from "zod";

/** a customer's vote and comments, from the public page. No sign-in: the page's link is the key */
export async function submitFeedbackAction(input: z.input<typeof submitInput>): Promise<ActionResult<{ voted: boolean; already: boolean; feedback: boolean }>> {
  try { return { ok: true, data: await submitFeedback(await getBaseDb(), input, await clientIp()) }; } catch (e) { return toResult(e); }
}
