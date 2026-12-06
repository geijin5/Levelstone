"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { setAcceptOnline, startOnboarding } from "@/lib/payments/connect";
import { setMoneyAccounts } from "@/lib/payments/money-flow";
import { writeOffDispute } from "@/lib/payments/dispute-write-off";
import { toResult, type ActionResult } from "@/lib/actions/result";

/** an admin starts (or finishes) Stripe's setup for this business's own account */
export async function startPaymentsSetupAction(): Promise<ActionResult> {
  let url: string;
  try {
    const { companyId } = await actionContext("manage_company");
    url = await startOnboarding(await getBaseDb(), companyId);
  } catch (e) {
    return toResult(e);
  }
  redirect(url);
}

export async function setAcceptOnlineAction(on: boolean): Promise<ActionResult> {
  try {
    const { companyId } = await actionContext("manage_company");
    await setAcceptOnline(await getBaseDb(), companyId, on);
    revalidatePath("/settings/payments");
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function setMoneyAccountsAction(input: { payoutAccountId: string; feeAccountId: string }): Promise<ActionResult> {
  try {
    const { companyId } = await actionContext("manage_company");
    await setMoneyAccounts(await getBaseDb(), companyId, input);
    revalidatePath("/settings/payments");
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

/** write off what a lost card dispute left owing on its invoice (a credit memo against Bad debts) */
export async function writeOffDisputeAction(disputeId: string): Promise<ActionResult<{ id: string }>> {
  try {
    const { db, companyId, today } = await actionContext("write");
    const id = await writeOffDispute(db, companyId, String(disputeId).slice(0, 255), today);
    revalidatePath("/settings/payments");
    revalidatePath("/sales", "layout");
    return { ok: true, data: { id } };
  } catch (e) {
    return toResult(e);
  }
}
