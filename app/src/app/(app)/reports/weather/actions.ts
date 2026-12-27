"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { lookUpAddress, placeInput, removePlace, savePlace, syncPlace } from "@/lib/services/weather";

const run = async <T,>(fn: () => Promise<T>): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/reports/weather"); return { ok: true, data }; } catch (e) { return toResult(e); }
};

export async function lookUpAction(address: string): Promise<ActionResult<{ lat: number; lon: number; matched: string }>> {
  return run(async () => { await actionContext("write"); return lookUpAddress(String(address)); });
}
export async function savePlaceAction(input: z.input<typeof placeInput>): Promise<ActionResult<string>> {
  return run(async () => {
    const { db, companyId, company, today } = await actionContext("write");
    return savePlace(db, await getBaseDb(), companyId, input, { today, tz: company.timezone || "UTC" });
  });
}
export async function removePlaceAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removePlace(db, companyId, id); return undefined; });
}
export async function refreshWeatherAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => {
    const { db, companyId, company, today } = await actionContext("read");
    if (!(await db.query(`select 1 from weather_places where id = $1 and company_id = $2`, [id, companyId])).rows.length) throw new Error("not found");
    await syncPlace(await getBaseDb(), id, { today, tz: company.timezone || "UTC" });
    return undefined;
  });
}
