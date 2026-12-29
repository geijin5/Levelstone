"use server";
import type { z } from "zod";
import { getBaseDb } from "@/lib/db/client";
import { clientIp } from "@/lib/auth/session";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { submitRequest, type requestInput } from "@/lib/services/catering-requests";

/** a catering request from the business's website. No sign-in: the form's link is the key */
export async function submitRequestAction(input: z.input<typeof requestInput>): Promise<ActionResult<undefined>> {
  try { await submitRequest(await getBaseDb(), input, await clientIp()); return { ok: true, data: undefined }; } catch (e) { return toResult(e); }
}
