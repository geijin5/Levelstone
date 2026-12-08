"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { UserError } from "@/lib/services/lists";
import { sendStatement } from "@/lib/services/statements";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string };

export async function emailStatement(customerId: string, input: { to: string; message?: string }): Promise<ActionResult<{ to: string[] }>> {
  try {
    const { db, companyId, today, user } = await actionContext("write");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const r = await sendStatement(db, companyId, customerId, input, { today, replyTo: user.email });
    revalidatePath("/sales/statements/new");
    return { ok: true, data: { to: r.to } };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { ok: false, message: e.message };
    if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
    console.error(e);
    return { ok: false, message: "The statement couldn’t be sent. Try again in a minute." };
  }
}
