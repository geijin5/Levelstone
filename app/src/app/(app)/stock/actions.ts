"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { stockAlertsQuietly } from "@/lib/services/alerts";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import {
  addBarcode, createStockItem, lookupCode, makeLabelCode, receiveMany, recordMove, recordTransfer, removeBarcode, setStockItemActive, setUnitCost, undoMove, updateStockItem,
  type barcodeInput, type itemInput, type moveInput, type receiveInput, type Scanned, type transferInput,
} from "@/lib/services/stock";
import { refreshSquareCatalog, setSquareLinks, syncAllSquareStock, syncSquareStock, type linksInput } from "@/lib/services/stock-square";
import { newMenuLink, saveMenu, setMenuItem, type menuInput, type menuItemInput } from "@/lib/services/stock-menu";

const done = (id?: string) => { revalidatePath("/stock"); if (id) revalidatePath(`/stock/${id}`); };
/** after the answer has gone back: tell whoever wants to know if something ran out or got low */
const alertsLater = (companyId: string) => after(async () => stockAlertsQuietly(await getBaseDb(), companyId));
const run = async <T,>(fn: () => Promise<T>, after?: () => void): Promise<ActionResult<T>> => {
  try { const data = await fn(); after?.(); return { ok: true, data }; } catch (e) { return toResult(e); }
};

export async function createItemAction(input: z.input<typeof itemInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId, today } = await actionContext("write"); return createStockItem(db, companyId, input, today); }, () => done());
}
export async function updateItemAction(id: string, input: z.input<typeof itemInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await updateStockItem(db, companyId, id, input); return undefined; }, () => done(id));
}
export async function setActiveAction(id: string, active: boolean): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setStockItemActive(db, companyId, id, active); return undefined; }, () => done(id));
}
export async function addBarcodeAction(id: string, input: z.input<typeof barcodeInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await addBarcode(db, companyId, id, input); return undefined; }, () => done(id));
}
export async function makeCodeAction(id: string): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return makeLabelCode(db, companyId, id); }, () => done(id));
}
export async function removeBarcodeAction(itemId: string, barcodeId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeBarcode(db, companyId, barcodeId); return undefined; }, () => done(itemId));
}

/** what a scanned code is; null when it isn't on anything yet */
export async function lookupAction(code: string, locationId: string | null): Promise<ActionResult<Scanned | null>> {
  return run(async () => { const { db, companyId } = await actionContext("read"); return lookupCode(db, companyId, code.slice(0, 64), locationId); });
}
export async function moveAction(input: z.input<typeof moveInput>): Promise<ActionResult<{ id: string | null; onHand: number }>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); const r = await recordMove(db, companyId, input); alertsLater(companyId); return r; }, () => done(input.itemId));
}
export async function transferAction(input: z.input<typeof transferInput>): Promise<ActionResult<{ id: string; onHandFrom: number; onHandTo: number }>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); const r = await recordTransfer(db, companyId, input); alertsLater(companyId); return r; }, () => done(input.itemId));
}
export async function receiveAction(input: z.input<typeof receiveInput>): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); const r = await receiveMany(db, companyId, input); alertsLater(companyId); return r; }, () => { done(); revalidatePath("/stock/shopping"); });
}
export async function setCostAction(id: string, dollars: string): Promise<ActionResult<number | null>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return setUnitCost(db, companyId, id, dollars); }, () => { done(id); revalidatePath("/stock/profit"); });
}
export async function undoAction(moveId: string, itemId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await undoMove(db, companyId, moveId); alertsLater(companyId); return undefined; }, () => done(itemId));
}

/** when Stock is opened: Square sales since the last look, if it's been a few minutes */
export async function syncOnOpenAction(): Promise<ActionResult<{ moves: number }>> {
  return run(async () => {
    const { companyId } = await actionContext("read");
    const r = await syncAllSquareStock(await getBaseDb(), { companyId, staleMs: 3 * 60_000 });
    return { moves: r.moves };
  }, () => revalidatePath("/stock"));
}

async function ownConnection(connectionId: string) {
  const { db, companyId } = await actionContext("write");
  const ok = (await db.query(`select 1 from bank_connections where id = $1 and company_id = $2 and provider = 'square'`, [connectionId, companyId])).rows.length;
  if (!ok) throw new Error("not this company's Square connection");
  return { db, companyId };
}
export async function syncNowAction(connectionId: string): Promise<ActionResult<{ moves: number } | { skipped: string }>> {
  return run(async () => {
    const { companyId } = await ownConnection(connectionId);
    const base = await getBaseDb();
    const r = await syncSquareStock(base, connectionId);
    if ("moves" in r && r.moves) alertsLater(companyId);
    return "moves" in r ? { moves: r.moves } : { skipped: r.skipped };
  }, () => { revalidatePath("/stock"); revalidatePath("/stock/square"); });
}
export async function refreshCatalogAction(connectionId: string): Promise<ActionResult<{ entries: number } | { skipped: string }>> {
  return run(async () => {
    await ownConnection(connectionId);
    const r = await refreshSquareCatalog(await getBaseDb(), connectionId);
    return "entries" in r ? { entries: r.entries } : { skipped: "skipped" in r ? r.skipped : "error" };
  }, () => revalidatePath("/stock/square"));
}
export async function setLinksAction(input: z.input<typeof linksInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await ownConnection(input.connectionId); await setSquareLinks(db, companyId, input); return undefined; }, () => revalidatePath("/stock/square"));
}

export async function saveMenuAction(input: z.input<typeof menuInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveMenu(db, companyId, input); }, () => revalidatePath("/stock/menu"));
}
export async function newMenuLinkAction(): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return newMenuLink(db, companyId); }, () => revalidatePath("/stock/menu"));
}
export async function setMenuItemAction(id: string, input: z.input<typeof menuItemInput>): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await setMenuItem(db, companyId, id, input); return undefined; }, () => revalidatePath("/stock/menu"));
}
