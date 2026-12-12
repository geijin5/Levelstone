"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { square, squareConfigured } from "@/lib/banking/square";
import { checkStart, disconnectSquare, syncSquare } from "@/lib/services/square-feed";
import { SQUARE_COOKIE } from "@/lib/services/square-cookie";
import { assertConnection } from "@/lib/services/bank-connections";
import { UserError } from "@/lib/services/lists";
import { toResult, type ActionResult } from "@/lib/actions/result";

const done = () => { revalidatePath("/banking"); revalidatePath("/banking/connections"); };

export async function refreshBankAction(connectionId: string): Promise<ActionResult<{ added: number } | { skipped: string }>> {
  try {
    const { db, companyId } = await actionContext("write");
    await assertConnection(db, companyId, connectionId);
    const r = await syncSquare(await getBaseDb(), connectionId);
    done();
    return { ok: true, data: "added" in r ? { added: r.added } : { skipped: r.skipped } };
  } catch (e) {
    return toResult(e);
  }
}

export async function disconnectBankAction(connectionId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await assertConnection(db, companyId, connectionId);
    await disconnectSquare(await getBaseDb(), companyId, connectionId);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

/**
 * Off to Square's own sign-in page. What the person chose here, and a one-time state to check on
 * the way back, wait in a short-lived cookie that only this server can read.
 */
export async function startSquareAction(input: { startDate?: string; target?: string; connectionId?: string | null }): Promise<ActionResult> {
  let url: string;
  try {
    if (!squareConfigured()) throw new UserError("Square isn’t switched on here yet.");
    const { db, companyId, today } = await actionContext("write");
    const start = checkStart({ startDate: input.startDate ?? today, target: input.target ?? "new", connectionId: input.connectionId ?? null }, today);
    if (start.connectionId) await assertConnection(db, companyId, start.connectionId);
    const state = randomBytes(24).toString("base64url");
    (await cookies()).set(SQUARE_COOKIE, Buffer.from(JSON.stringify({ state, companyId, ...start })).toString("base64url"), {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/square", maxAge: 15 * 60,
    });
    url = square.authorizeUrl(state);
  } catch (e) {
    return toResult(e);
  }
  redirect(url);
}
