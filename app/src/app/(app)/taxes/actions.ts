"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { can } from "@/lib/auth/permissions";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { closingOverride } from "@/lib/services/accounting";
import { UserError } from "@/lib/services/lists";
import {
  recordTaxPayment, saveAgency, saveCode, saveRate, setSalesTaxSettings, setTaxActive,
  type agencyInput, type codeInput, type rateInput, type salesTaxSettingsInput, type taxPaymentInput,
} from "@/lib/services/sales-tax";

const done = () => { revalidatePath("/taxes"); revalidatePath("/taxes/setup"); };

export async function saveSalesTaxSettingsAction(input: z.input<typeof salesTaxSettingsInput>): Promise<ActionResult> {
  try {
    const { db, companyId, company } = await actionContext("write");
    if (!can(company.role, "manage_company")) throw new UserError("Only an admin can turn sales tax on or off.");
    await setSalesTaxSettings(db, companyId, input);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function saveAgencyAction(id: string | null, input: z.input<typeof agencyInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const saved = await saveAgency(db, companyId, id, input);
    done();
    return { ok: true, data: { id: saved } };
  } catch (e) { return toResult(e); }
}

export async function saveRateAction(id: string | null, input: z.input<typeof rateInput>): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await saveRate(db, companyId, id, input);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function saveCodeAction(id: string | null, input: z.input<typeof codeInput>): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await saveCode(db, companyId, id, input);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function setTaxActiveAction(kind: "agency" | "rate" | "code", id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setTaxActive(db, companyId, kind, id, active);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function recordTaxPaymentAction(input: z.input<typeof taxPaymentInput>, closingPassword?: string | null): Promise<ActionResult<{ id: string }>> {
  try {
    const c = await actionContext("write");
    const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
    const id = await recordTaxPayment(c.db, c.companyId, input, override);
    done();
    revalidatePath("/banking");
    return { ok: true, data: { id } };
  } catch (e) { return toResult(e); }
}
