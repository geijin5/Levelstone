"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { closingOverride } from "@/lib/services/accounting";
import {
  acceptSuggestions, addFromFeed, deleteRule, excludeLines, importStatement, matchFromFeed, matchOptions, moveRule, restoreLines, saveRule, setRuleActive, undoLine,
  type addInput, type ImportResult, type matchInput, type RuleInput,
} from "@/lib/services/banking";
import { checkStatement, type StatementWarning } from "@/lib/services/statement-check";
import type { CsvMapping } from "@/lib/banking/parse";
import type { z } from "zod";
import { toResult, type ActionResult } from "@/lib/actions/result";

async function writeCtx(closingPassword?: string | null) {
  const c = await actionContext("write");
  const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
  return { ...c, override };
}
const done = () => revalidatePath("/banking");

// S07 -----------------------------------------------------------------------

type StatementFile = { accountId: string; fileName: string; text: string; mapping: CsvMapping | null };

/** does this file look like it belongs to the account picked? */
export async function checkStatementAction(input: StatementFile): Promise<ActionResult<StatementWarning[]>> {
  try {
    const { db, companyId } = await actionContext("write");
    return { ok: true, data: await checkStatement(db, companyId, input) };
  } catch (e) {
    return toResult(e);
  }
}

/** `confirmed`: the person saw the warnings and said to import anyway */
export async function importStatementAction(input: StatementFile, confirmed = false): Promise<ActionResult<ImportResult>> {
  try {
    const { db, companyId } = await actionContext("write");
    if (!confirmed && (await checkStatement(db, companyId, input)).some((w) => w.tone === "stop")) {
      return { ok: false, message: "Check the warning above, then import.", field: "confirm" };
    }
    const r = await importStatement(db, companyId, input);
    done();
    return { ok: true, data: r };
  } catch (e) {
    return toResult(e);
  }
}

// S05 -----------------------------------------------------------------------

export async function addLineAction(lineId: string, input: z.input<typeof addInput>, closingPassword?: string | null): Promise<ActionResult<{ id: string }>> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    const id = await addFromFeed(db, companyId, lineId, input, override);
    done();
    return { ok: true, data: { id } };
  } catch (e) {
    return toResult(e);
  }
}

export async function matchLineAction(lineId: string, input: z.input<typeof matchInput>, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await matchFromFeed(db, companyId, lineId, input, override);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export type MatchChoices = {
  transactions: { id: string; label: string; contact: string | null; date: string; cents: number }[];
  openDocs: { id: string; label: string; contact: string; due: string | null; cents: number }[];
};
export async function matchOptionsAction(lineId: string): Promise<ActionResult<MatchChoices>> {
  try {
    const { db, companyId } = await actionContext("write");
    const o = await matchOptions(db, companyId, lineId);
    if (!o) return { ok: false, message: "That bank line no longer exists" };
    return { ok: true, data: { transactions: o.transactions, openDocs: o.openDocs } };
  } catch (e) {
    return toResult(e);
  }
}

export async function excludeAction(ids: string[]): Promise<ActionResult<{ n: number }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const n = await excludeLines(db, companyId, ids.slice(0, 500));
    done();
    return { ok: true, data: { n } };
  } catch (e) {
    return toResult(e);
  }
}

export async function restoreAction(ids: string[]): Promise<ActionResult<{ n: number }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const n = await restoreLines(db, companyId, ids.slice(0, 500));
    done();
    return { ok: true, data: { n } };
  } catch (e) {
    return toResult(e);
  }
}

export async function undoAction(lineId: string, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await undoLine(db, companyId, lineId, override);
    done();
    return { ok: true };
  } catch (e) {
    return toResult(e);
  }
}

export async function acceptAction(ids: string[]): Promise<ActionResult<{ done: number; skipped: number; failed: number; firstError: string | null }>> {
  try {
    const { db, companyId } = await actionContext("write");
    const r = await acceptSuggestions(db, companyId, ids);
    done();
    return { ok: true, data: { done: r.done, skipped: r.skipped, failed: r.failed.length, firstError: r.failed[0]?.message ?? null } };
  } catch (e) {
    return toResult(e);
  }
}

// S08 -----------------------------------------------------------------------

export async function saveRuleAction(id: string | null, input: RuleInput): Promise<ActionResult> {
  let applied = 0;
  try {
    const { db, companyId } = await actionContext("write");
    applied = (await saveRule(db, companyId, id, input)).applied;
  } catch (e) {
    return toResult(e);
  }
  done();
  revalidatePath("/banking/rules");
  redirect(`/banking/rules?saved=${applied}`);
}

export async function deleteRuleAction(id: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await deleteRule(db, companyId, id);
  } catch (e) {
    return toResult(e);
  }
  done();
  revalidatePath("/banking/rules");
  return { ok: true };
}

export async function ruleActiveAction(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setRuleActive(db, companyId, id, active);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/banking/rules");
  return { ok: true };
}

export async function moveRuleAction(id: string, dir: "up" | "down"): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await moveRule(db, companyId, id, dir);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/banking/rules");
  return { ok: true };
}
