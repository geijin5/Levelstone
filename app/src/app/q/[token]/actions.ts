"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getBaseDb } from "@/lib/db/client";
import { hit } from "@/lib/auth/rate-limit";
import { answerQuote } from "@/lib/services/catering-quotes";
import { UserError } from "@/lib/services/lists";

/** the customer accepts or declines a catering quote from its link (no login: the link is the key) */
export async function answerQuoteAction(token: string, answer: "accepted" | "declined", name: string, note: string): Promise<{ ok: boolean; message?: string }> {
  const t = String(token).slice(0, 80);
  try {
    const base = await getBaseDb();
    await hit(base, { key: `quote-answer:${t.slice(0, 16)}`, max: 10, windowSec: 60 * 60 });
    await answerQuote(base, t, { answer, name, note });
  } catch (e) {
    if (e instanceof UserError) return { ok: false, message: e.message };
    if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
    console.error(`quote answer failed: ${(e as Error).message}`);
    return { ok: false, message: "That didn’t go through. Try again in a minute." };
  }
  revalidatePath(`/q/${t}`);
  return { ok: true };
}
