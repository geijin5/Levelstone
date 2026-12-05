"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { plaidConfigured } from "@/lib/banking/plaid";
import { assertConnection, connectBank, disconnectBank, linkToken, reconnected, syncConnection, type connectInput } from "@/lib/services/bank-connections";
import { UserError } from "@/lib/services/lists";
import { toResult, type ActionResult } from "@/lib/actions/result";
import type { z } from "zod";

const done = () => { revalidatePath("/banking"); revalidatePath("/banking/connections"); };
const syncLater = (base: Awaited<ReturnType<typeof getBaseDb>>, id: string) =>
  after(async () => {
    try { await syncConnection(base, id); } catch (e) { console.error(`bank sync failed: ${(e as Error).message}`); }
  });

function needPlaid() {
  if (!plaidConfigured()) throw new UserError("Bank connections aren’t switched on here yet. Upload a statement instead.");
}

/** a Link token: to connect a new bank, or with an id to sign in to that one again */
export async function linkTokenAction(connectionId: string | null): Promise<ActionResult<{ token: string }>> {
  try {
    needPlaid();
    const { db, companyId, user } = await actionContext("write");
    if (connectionId) await assertConnection(db, companyId, connectionId);
    return { ok: true, data: { token: await linkToken(await getBaseDb(), companyId, user.id, connectionId) } };
  } catch (e) {
    return toResult(e);
  }
}

export async function connectBankAction(input: z.input<typeof connectInput>): Promise<ActionResult> {
  try {
    needPlaid();
    const { db, companyId, today } = await actionContext("write");
    const base = await getBaseDb();
    const id = await connectBank(base, db, companyId, input, today);
    // the bank's history can take a minute to be ready; Plaid's webhook brings the rest
    syncLater(base, id);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function refreshBankAction(connectionId: string): Promise<ActionResult<{ added: number } | { skipped: string }>> {
  try {
    needPlaid();
    const { db, companyId } = await actionContext("write");
    await assertConnection(db, companyId, connectionId);
    const r = await syncConnection(await getBaseDb(), connectionId);
    done();
    return { ok: true, data: "added" in r ? { added: r.added } : { skipped: r.skipped } };
  } catch (e) {
    return toResult(e);
  }
}

export async function reconnectedAction(connectionId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await assertConnection(db, companyId, connectionId);
    const base = await getBaseDb();
    await reconnected(base, companyId, connectionId);
    syncLater(base, connectionId);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function disconnectBankAction(connectionId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await assertConnection(db, companyId, connectionId);
    await disconnectBank(await getBaseDb(), companyId, connectionId);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}
