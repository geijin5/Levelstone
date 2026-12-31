"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { markPrinted, saveMenuItems, saveMenuSettings, type menuItemsInput, type menuSettingsInput } from "@/lib/services/price-menu";
import { refreshSquareCatalog } from "@/lib/services/stock-square";
import { UserError } from "@/lib/services/lists";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/stock/price-menu"); revalidatePath("/"); return { ok: true, data }; } catch (e) { return toResult(e); }
};
export async function saveMenuSettingsAction(input: z.input<typeof menuSettingsInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await saveMenuSettings(db, companyId, input); return undefined; });
}
export async function saveMenuItemsAction(input: z.input<typeof menuItemsInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await saveMenuItems(db, companyId, input); return undefined; });
}
export async function markPrintedAction(): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await markPrinted(db, companyId); return undefined; });
}
/** reads every connected Square account's items and prices again */
export async function readPricesAction(): Promise<ActionResult<number>> {
  return run(async () => {
    const { db, companyId } = await actionContext("write");
    const conns = (await db.query<{ id: string }>(`select id from bank_connections where company_id = $1 and provider = 'square' and status <> 'disconnected'`, [companyId])).rows;
    if (!conns.length) throw new UserError("Connect Square first");
    const base = await getBaseDb();
    let n = 0;
    for (const c of conns) {
      const r = await refreshSquareCatalog(base, c.id);
      if ("entries" in r) n += r.entries;
      else if ("skipped" in r && r.skipped === "needs_scopes") throw new UserError("Square needs to be signed in again to read items: Stock → Square → Sign in again");
      else if ("skipped" in r && r.skipped !== "busy") throw new UserError(`Square didn’t answer${"message" in r && r.message ? `: ${r.message}` : ""}`);
    }
    return n;
  });
}
