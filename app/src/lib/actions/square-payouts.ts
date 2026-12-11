"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { matchPayoutDeposit, recordPayout } from "@/lib/services/square-payouts";

const done = () => { revalidatePath("/banking/square-payouts"); revalidatePath("/banking"); };

export async function recordPayoutAction(payoutLineId: string, toAccountId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await recordPayout(db, companyId, payoutLineId, toAccountId);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function matchPayoutDepositAction(depositLineId: string, transferId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await matchPayoutDeposit(db, companyId, depositLineId, transferId);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}
