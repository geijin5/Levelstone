"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { appUrl } from "@/lib/auth/session";
import { getBaseDb } from "@/lib/db/client";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { UserError } from "@/lib/services/lists";
import { emailPortal, makePortal, removePortal } from "@/lib/services/portal";

type R<T = undefined> = { ok: true; data?: T } | { ok: false; message: string };
function fail(e: unknown): R<never> {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
  console.error(e);
  return { ok: false, message: "That didn’t work. Try again." };
}

export async function makePortalAction(customerId: string): Promise<R<{ url: string }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const url = await makePortal(db, companyId, customerId, appUrl());
    revalidatePath(`/sales/customers/${customerId}`);
    return { ok: true, data: { url } };
  } catch (e) { return fail(e); }
}

export async function removePortalAction(customerId: string): Promise<R> {
  try {
    const { db, companyId } = await actionContext("write");
    await removePortal(db, companyId, customerId);
    revalidatePath(`/sales/customers/${customerId}`);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function emailPortalAction(customerId: string, input: { to: string; message?: string }): Promise<R<{ to: string[] }>> {
  try {
    const { db, companyId, user } = await actionContext("write");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const r = await emailPortal(db, companyId, customerId, input, { appUrl: appUrl(), replyTo: user.email });
    revalidatePath(`/sales/customers/${customerId}`);
    return { ok: true, data: r };
  } catch (e) { return fail(e); }
}
