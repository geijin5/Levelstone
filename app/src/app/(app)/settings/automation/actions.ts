"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import { UserError } from "@/lib/services/lists";
import { setCustomerReminders, setReminderSettings, sendOverdueReminder, type ReminderSettings } from "@/lib/services/reminders";
import { nextInstallment, sendEstimatedTax, setEstTaxSettings, type EstTaxSettings } from "@/lib/services/estimated-tax";

import { sendWeeklySummary, setWeeklySettings } from "@/lib/services/weekly-summary";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string };

function toResult(e: unknown): ActionResult<never> {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message };
  console.error(e);
  return { ok: false, message: "That didn’t save. It’s safe to try again." };
}

export async function saveReminders(input: ReminderSettings): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setReminderSettings(db, companyId, input);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings/automation");
  return { ok: true };
}

export async function saveEstTax(input: EstTaxSettings): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setEstTaxSettings(db, companyId, input);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings/automation");
  return { ok: true };
}

export async function saveWeekly(enabled: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setWeeklySettings(db, companyId, { enabled });
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings/automation");
  return { ok: true };
}

/** last week's summary, now */
export async function sendWeeklyNow(): Promise<ActionResult<{ to: string[] }>> {
  try {
    const { companyId, today } = await actionContext("manage_company");
    const base = await getBaseDb();
    await hit(base, LIMITS.invoiceEmailPerCompany(companyId));
    const r = await sendWeeklySummary(base, companyId, today, { manual: true });
    if (r.status === "no_recipient") return { ok: false, message: "There's nobody to send it to. Add the business email in Settings, Contact details." };
    if (r.status !== "sent") return { ok: false, message: "The email couldn't be sent. Try again in a minute." };
    return { ok: true, data: { to: r.to } };
  } catch (e) {
    return toResult(e);
  }
}

/** "Send now": the reminder for the next estimated tax payment */
export async function sendEstTaxNow(): Promise<ActionResult<{ to: string[] }>> {
  try {
    const { companyId, today, company } = await actionContext("manage_company");
    const base = await getBaseDb();
    await hit(base, LIMITS.invoiceEmailPerCompany(companyId));
    const entity = (await base.query<{ entity_type: string | null }>(`select entity_type from companies where id = $1`, [company.id])).rows[0]?.entity_type ?? null;
    // the admins' emails come from the login table, which only the owner connection reads
    const r = await sendEstimatedTax(base, companyId, nextInstallment(today, entity), { manual: true });
    revalidatePath("/settings/automation");
    if (r.status === "no_recipient") return { ok: false, message: "There's nobody to send it to. Add the business email in Settings, Contact details." };
    if (r.status !== "sent") return { ok: false, message: "The email couldn't be sent. Try again in a minute." };
    return { ok: true, data: { to: r.to } };
  } catch (e) {
    return toResult(e);
  }
}

/** a customer in or out of overdue reminders */
export async function saveCustomerReminders(contactId: string, on: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setCustomerReminders(db, companyId, contactId, on);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/sales/customers/${contactId}`);
  return { ok: true };
}

/** "Send a reminder" on an overdue invoice */
export async function sendReminderNow(invoiceId: string): Promise<ActionResult<{ to: string[] }>> {
  try {
    const { db, companyId, today } = await actionContext("write");
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const r = await sendOverdueReminder(db, companyId, invoiceId, "manual", { today });
    revalidatePath(`/sales/invoices/${invoiceId}`);
    if (r.status === "no_email") return { ok: false, message: "This customer has no email address. Add one on their page first." };
    if (r.status === "not_owed") return { ok: false, message: "Nothing is owed on this invoice." };
    if (r.status !== "sent") return { ok: false, message: "The reminder couldn't be sent. Try again in a minute." };
    return { ok: true, data: { to: r.to } };
  } catch (e) {
    return toResult(e);
  }
}
