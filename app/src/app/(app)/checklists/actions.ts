"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { notify } from "@/lib/services/alerts";
import { UserError } from "@/lib/services/lists";
import {
  addSeasonLists, addStarterLists, finishRun, runEditable, moveChecklistItem, openRun, removeChecklist, removeChecklistItem, saveChecklist, saveChecklistItem, setCheck,
  type checkInput, type itemInput, type listInput,
} from "@/lib/services/checklists";

const run = async <T,>(fn: () => Promise<T>, paths: string[] = []): Promise<ActionResult<T>> => {
  try { const data = await fn(); revalidatePath("/checklists"); for (const p of paths) revalidatePath(p); return { ok: true, data }; } catch (e) { return toResult(e); }
};

export async function starterAction(): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return addStarterLists(db, companyId); }, ["/checklists/setup"]);
}
export async function seasonStarterAction(): Promise<ActionResult<number>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return addSeasonLists(db, companyId); }, ["/checklists/setup"]);
}
export async function saveListAction(input: z.input<typeof listInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveChecklist(db, companyId, input); }, ["/checklists/setup"]);
}
export async function removeListAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeChecklist(db, companyId, id); return undefined; }, ["/checklists/setup"]);
}
export async function saveItemAction(input: z.input<typeof itemInput>): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); return saveChecklistItem(db, companyId, input); }, ["/checklists/setup"]);
}
export async function removeItemAction(id: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await removeChecklistItem(db, companyId, id); return undefined; }, ["/checklists/setup"]);
}
export async function moveItemAction(id: string, dir: "up" | "down"): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId } = await actionContext("write"); await moveChecklistItem(db, companyId, id, dir); return undefined; }, ["/checklists/setup"]);
}
export async function openRunAction(checklistId: string, locationId: string | null): Promise<ActionResult<string>> {
  return run(async () => { const { db, companyId, user, today } = await actionContext("write"); return openRun(db, companyId, user.id, { checklistId, locationId, date: today }); });
}
export async function checkAction(input: z.input<typeof checkInput>): Promise<ActionResult<{ outOfRange: boolean }>> {
  return run(async () => {
    const { db, companyId, user, today } = await actionContext("write");
    const run = (await db.query<{ run_date: string; schedule: "daily" | "season"; completed_at: string | null }>(
      `select r.run_date::text, c.schedule, r.completed_at::text from checklist_runs r join checklists c on c.id = r.checklist_id where r.id = $1 and r.company_id = $2`, [input.runId, companyId])).rows[0];
    if (run && !runEditable(run, today)) throw new UserError("Only today’s checklist can be changed.");
    const r = await setCheck(db, companyId, user.id, input);
    if (r?.outOfRange) {
      const where = r.location ? ` at ${r.location}` : "";
      const line = `${r.item}${where}: ${r.value}${r.unit ?? ""} (${r.checklist})`;
      after(async () => {
        try { await notify(await getBaseDb(), companyId, "readings", { title: `Reading off${where}: ${r.item}`, lines: [line], href: `/checklists/runs/${input.runId}` }); }
        catch (e) { console.error(`reading alert: ${(e as Error).message}`); }
      });
    }
    return { outOfRange: !!r?.outOfRange };
  }, [`/checklists/runs/${input.runId}`]);
}
export async function finishAction(runId: string): Promise<ActionResult<undefined>> {
  return run(async () => { const { db, companyId, user } = await actionContext("write"); await finishRun(db, companyId, user.id, runId); return undefined; }, [`/checklists/runs/${runId}`]);
}
