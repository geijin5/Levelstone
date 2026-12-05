"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getBaseDb } from "@/lib/db/client";
import { userDb } from "@/lib/db/core";
import { requireUser } from "@/lib/auth/session";
import { createCompany, getCompany } from "@/lib/services/company";
import { UserError } from "@/lib/services/lists";
import { CHART_KIND_KEYS, type ChartKind } from "@/lib/starter-charts";

const schema = z.object({
  name: z.string().trim().min(1, "Enter your business name").max(120),
  timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Choose a time zone"),
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12),
  accountingMethod: z.enum(["accrual", "cash"]),
  industry: z.string().trim().max(80).optional(),
  chart: z.enum(CHART_KIND_KEYS as [ChartKind, ...ChartKind[]]).optional().default("general"),
});

export type SetupState = { errors?: Partial<Record<keyof z.infer<typeof schema>, string>>; message?: string };

export async function setupCompany(_prev: SetupState, form: FormData): Promise<SetupState> {
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    const errors: SetupState["errors"] = {};
    for (const i of parsed.error.issues) errors[i.path[0] as keyof typeof errors] ??= i.message;
    return { errors };
  }
  const user = await requireUser();
  const db = userDb(await getBaseDb(), user.id);
  if (await getCompany(db)) redirect("/");
  try {
    await createCompany(db, parsed.data);
  } catch (e) {
    if (e instanceof UserError) return { message: e.message }; // the beta filled while the form was open
    throw e;
  }
  redirect("/");
}
