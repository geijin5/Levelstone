"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { UserError } from "@/lib/services/lists";
import { sendYearEnd, setAccountTaxLine, setTaxForm, yearEndSchedule, type YearEndKind } from "@/lib/services/year-end";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };

function toResult(e: unknown): ActionResult<never> {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
  console.error(e);
  return { ok: false, message: "That didn’t save. It’s safe to try again." };
}

export async function saveTaxForm(form: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setTaxForm(db, companyId, form);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings/taxes");
  return { ok: true };
}

/** `code` null: back to automatic */
export async function saveTaxLine(accountId: string, form: string, code: string | null): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setAccountTaxLine(db, companyId, accountId, form, code);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings/taxes");
  return { ok: true };
}

/** "Send now": the review reminder for this fiscal year, or the pack for the one that just ended */
export async function sendYearEndNow(kind: YearEndKind): Promise<ActionResult<{ to: string[] }>> {
  try {
    const { db, companyId, today } = await actionContext("manage_company");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const company = (await db.query<{ fiscal_year_start_month: number }>(`select fiscal_year_start_month from companies where id = $1`, [companyId])).rows[0];
    const s = yearEndSchedule(today, company.fiscal_year_start_month);
    // the admins' emails come from the login table, which only the owner connection reads
    const r = await sendYearEnd(await getBaseDb(), companyId, kind, kind === "review" ? s.current : s.last, { manual: true, today });
    revalidatePath("/settings/taxes");
    if (r.status === "no_recipient") return { ok: false, message: "There's nobody to send it to. Add the business email in Settings → Contact details." };
    if (r.status !== "sent") return { ok: false, message: "The email couldn't be sent. Try again in a minute." };
    return { ok: true, data: { to: r.to } };
  } catch (e) {
    return toResult(e);
  }
}
