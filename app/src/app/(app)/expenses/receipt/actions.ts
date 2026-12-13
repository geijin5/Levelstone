"use server";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError, type z } from "zod";
import { actionContext } from "@/lib/context";
import { createExpense, expenseInput } from "@/lib/services/purchases";
import { UserError } from "@/lib/services/lists";
import { linkFormFiles } from "@/lib/actions/form-files";
import { attachReceipt } from "@/lib/services/receipt-match";
import { txnHref } from "@/lib/util/txn-labels";

export type ActionResult = { ok: true } | { ok: false; message: string; field?: string };

/** the receipt is for something already in the books: attach the photo there */
export async function attachReceiptAction(transactionId: string, files: string[]): Promise<ActionResult> {
  let to: string;
  try {
    const { db, companyId } = await actionContext("write");
    const t = await attachReceipt(db, companyId, transactionId, files);
    to = txnHref(t.txn_type, t.id);
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
    console.error(e);
    return { ok: false, message: "That didn’t attach. It’s safe to try again." };
  }
  redirect(to);
}

/** the expense from Snap a receipt, with the photo attached */
export async function saveReceiptExpense(input: z.input<typeof expenseInput>, files: string[], then: "view" | "new"): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await actionContext("write");
    id = await createExpense(db, companyId, input);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
    if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
    console.error(e);
    return { ok: false, message: "That didn’t save. It’s safe to try again." };
  }
  redirect(then === "new" ? `/expenses/receipt?saved=${id}` : `/expenses/expenses/${id}?saved=1`);
}
