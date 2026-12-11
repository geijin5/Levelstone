"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getBaseDb } from "@/lib/db/client";
import { hit } from "@/lib/auth/rate-limit";
import { respondToEstimate } from "@/lib/services/estimates";
import { UserError } from "@/lib/services/lists";

/** the customer accepts or declines from the emailed link (no login: the token is the key) */
export async function respondAction(token: string, answer: "accepted" | "rejected", name: string): Promise<{ ok: boolean; message?: string }> {
  const t = String(token).slice(0, 80);
  try {
    const base = await getBaseDb();
    await hit(base, { key: `estimate-response:${t.slice(0, 16)}`, max: 10, windowSec: 60 * 60 });
    await respondToEstimate(base, t, { answer, name });
  } catch (e) {
    if (e instanceof UserError) return { ok: false, message: e.message };
    if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
    console.error(`estimate response failed: ${(e as Error).message}`);
    return { ok: false, message: "That didn’t go through. Try again in a minute." };
  }
  revalidatePath(`/estimate/${t}`);
  return { ok: true };
}
