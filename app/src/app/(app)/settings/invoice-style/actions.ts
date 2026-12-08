"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { UserError } from "@/lib/services/lists";
import { saveDocStyle, type DocStyle } from "@/lib/services/doc-style";

export async function saveStyleAction(input: DocStyle): Promise<{ ok: true } | { ok: false; message: string; field?: string }> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await saveDocStyle(db, companyId, input);
    revalidatePath("/settings/invoice-style");
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
    if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
    console.error(e);
    return { ok: false, message: "That didn’t save. Try again." };
  }
}
