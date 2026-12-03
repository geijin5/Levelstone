"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { createCompany, getCompany } from "@/lib/services/company";

const schema = z.object({
  name: z.string().trim().min(1, "Enter your business name").max(120),
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Choose a time zone"),
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12),
  accountingMethod: z.enum(["accrual", "cash"]),
  industry: z.string().trim().max(80).optional(),
});

export type SetupState = { errors?: Partial<Record<keyof z.infer<typeof schema>, string>>; message?: string };

export async function setupCompany(_prev: SetupState, form: FormData): Promise<SetupState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    const errors: SetupState["errors"] = {};
    for (const i of parsed.error.issues) errors[i.path[0] as keyof typeof errors] ??= i.message;
    return { errors };
  }
  const db = await getDb();
  if (await getCompany(db)) redirect("/");
  await createCompany(db, parsed.data);
  redirect("/");
}
