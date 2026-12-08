"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { actionContext } from "@/lib/context";
import { UserError } from "@/lib/services/lists";
import { IMPORT_KINDS, type ImportKind, type ImportMapping } from "@/lib/import/fields";
import { planImport, publicPlan, runImport, type RowPlan } from "@/lib/services/import";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };
function fail(e: unknown): { ok: false; message: string } {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message };
  console.error(e);
  return { ok: false, message: "That didn’t work. Check the file and try again." };
}
function check(kind: string, rows: unknown): asserts rows is string[][] {
  if (!IMPORT_KINDS.includes(kind as ImportKind)) throw new UserError("Choose what you're importing");
  if (!Array.isArray(rows) || !rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string" && c.length <= 4000))) throw new UserError("That file couldn't be read");
}

export async function previewImport(kind: ImportKind, rows: string[][], mapping: ImportMapping): Promise<Result<RowPlan[]>> {
  try {
    check(kind, rows);
    const { db, companyId, today } = await actionContext("write");
    return { ok: true, data: publicPlan(await planImport(db, companyId, kind, rows, { ...mapping }, today)) };
  } catch (e) {
    return fail(e);
  }
}

export async function importRows(kind: ImportKind, rows: string[][], mapping: ImportMapping): Promise<Result<{ created: number; skipped: number; problems: RowPlan[] }>> {
  try {
    check(kind, rows);
    const { db, companyId, today } = await actionContext("write");
    const r = await runImport(db, companyId, kind, rows, { ...mapping }, today);
    revalidatePath(kind === "customers" ? "/sales/customers" : kind === "vendors" ? "/expenses/vendors" : "/sales/products");
    return { ok: true, data: r };
  } catch (e) {
    return fail(e);
  }
}
