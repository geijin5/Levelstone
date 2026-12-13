"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { closingOverride } from "@/lib/services/accounting";
import { createLoan, deleteLoan, recordLoanDeposit, recordRepayments, setLoanOwed, type loanInput, type owedInput } from "@/lib/services/loans";

async function writeCtx(closingPassword?: string | null) {
  const c = await actionContext("write");
  return { ...c, override: await closingOverride(await getBaseDb(), c.companyId, closingPassword) };
}
const done = () => { revalidatePath("/banking/square-loans"); revalidatePath("/banking"); };

export async function createLoanAction(input: z.input<typeof loanInput>): Promise<ActionResult> {
  try {
    const { db, companyId, today } = await writeCtx();
    await createLoan(db, companyId, input, today);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function recordDepositAction(loanId: string, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await recordLoanDeposit(db, companyId, loanId, override);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function recordRepaymentsAction(closingPassword?: string | null): Promise<ActionResult<{ entries: number; cents: number }>> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    const data = await recordRepayments(db, companyId, override);
    done();
    return { ok: true, data };
  } catch (e) { return toResult(e); }
}

export async function setOwedAction(loanId: string, input: z.input<typeof owedInput>, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const { db, companyId, today, override } = await writeCtx(closingPassword);
    await setLoanOwed(db, companyId, loanId, input, today, override);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}

export async function deleteLoanAction(loanId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await writeCtx();
    await deleteLoan(db, companyId, loanId);
    done();
    return { ok: true };
  } catch (e) { return toResult(e); }
}
