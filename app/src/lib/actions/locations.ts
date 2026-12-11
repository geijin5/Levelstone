"use server";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { syncConnection } from "@/lib/services/bank-connections";
import { toResult, type ActionResult } from "@/lib/actions/result";
import {
  mapSquareLocation, rereadSquareHistory, saveLocation, setAccountLocation, setLocationActive, setTransactionLocation, tagAccountHistory,
} from "@/lib/services/locations";

const PAGE = "/settings/locations";
const refreshAll = () => { revalidatePath(PAGE); revalidatePath("/reports/profit-by-location"); };

export async function saveLocationAction(id: string | null, name: string): Promise<ActionResult<{ id: string }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const saved = await saveLocation(db, companyId, id, { name });
    refreshAll();
    return { ok: true, data: { id: saved } };
  } catch (e) {
    return toResult(e);
  }
}

export async function locationActiveAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setLocationActive(db, companyId, id, active);
    refreshAll();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function accountLocationAction(accountId: string, locationId: string | null): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setAccountLocation(db, companyId, accountId, locationId);
    refreshAll();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function tagHistoryAction(accountId: string): Promise<ActionResult<{ tagged: number }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const tagged = await tagAccountHistory(db, companyId, accountId);
    refreshAll();
    return { ok: true, data: { tagged } };
  } catch (e) {
    return toResult(e);
  }
}

export async function setTxnLocationAction(txnId: string, locationId: string | null): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setTransactionLocation(db, companyId, txnId, locationId);
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function mapSquareAction(connectionId: string, squareLocationId: string, locationId: string | null): Promise<ActionResult<{ lines: number }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const lines = await mapSquareLocation(db, companyId, connectionId, squareLocationId, locationId);
    refreshAll();
    return { ok: true, data: { lines } };
  } catch (e) {
    return toResult(e);
  }
}

/** reads the Square history again so older lines learn their Square location */
export async function rereadSquareAction(connectionId: string): Promise<ActionResult<{ skipped?: string }>> {
  try {
    const { db, companyId } = await actionContext("write");
    await rereadSquareHistory(db, companyId, connectionId);
    const r = await syncConnection(await getBaseDb(), connectionId);
    refreshAll();
    revalidatePath("/banking");
    return { ok: true, data: "skipped" in r ? { skipped: r.skipped } : {} };
  } catch (e) {
    return toResult(e);
  }
}
