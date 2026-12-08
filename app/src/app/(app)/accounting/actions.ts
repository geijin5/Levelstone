"use server";
import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { UserError } from "@/lib/services/lists";
import { PostingError } from "@/lib/ledger/post";
import {
  closingOverride, createAccount, createJournalEntry, createTransfer, deleteTransaction, updateJournalEntry, updateTransfer, setAccountActive, setClosing,
  updateAccount, updateAdvanced, updateCompanyInfo, voidTransaction,
  type AccountInput, type JournalInput, type TransferInput,
} from "@/lib/services/accounting";
import { saveRegisterRow, type RowInput } from "@/lib/services/register-edit";
import { LOGO_MAX_BYTES, removeCompanyLogo, saveCompanyLogo } from "@/lib/services/logo";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };

function toResult(e: unknown): ActionResult<never> {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof PostingError) return { ok: false, message: e.message };
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return { ok: false, message: i.message, field: i.path.join(".") || undefined };
  }
  console.error(e);
  return { ok: false, message: "That didn’t save, and nothing in your books changed. It’s safe to try again." };
}

/** the write context plus the closing-password override (checked with the owner connection) */
async function writeCtx(closingPassword?: string | null) {
  const c = await actionContext("write");
  const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
  return { ...c, override };
}

// accounts (S14) -------------------------------------------------------------

export async function saveAccount(id: string | null, input: AccountInput, closingPassword?: string | null): Promise<ActionResult> {
  let saved: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    if (id) {
      await updateAccount(db, companyId, id, input);
      saved = id;
    } else {
      saved = await createAccount(db, companyId, input, override);
    }
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/accounting/accounts");
  redirect(`/accounting/accounts?saved=${saved}`);
}

export async function changeAccountActive(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setAccountActive(db, companyId, id, active);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/accounting/accounts");
  return { ok: true };
}

// journal entry (S35) and transfer (S36) ----------------------------------------

export async function saveJournalEntry(input: JournalInput, then: "view" | "new", closingPassword?: string | null): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createJournalEntry(db, companyId, input, override);
  } catch (e) {
    return toResult(e);
  }
  redirect(then === "new" ? `/accounting/journal-entries/new?saved=${id}` : `/accounting/journal-entries/${id}?saved=1`);
}

export async function saveTransfer(input: TransferInput, closingPassword?: string | null): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createTransfer(db, companyId, input, override);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/accounting/transfers/${id}?saved=1`);
}

/** S35 edit: rewrite a saved entry, then back to its page */
export async function saveJournalEdit(id: string, input: JournalInput, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateJournalEntry(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/accounting/journal-entries/${id}?saved=1`);
}

/** S36 edit */
export async function saveTransferEdit(id: string, input: TransferInput, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateTransfer(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/accounting/transfers/${id}?saved=1`);
}

// void and delete (every transaction view) ---------------------------------------

export async function voidTxn(id: string, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await voidTransaction(db, companyId, id, override);
  } catch (e) {
    return toResult(e);
  }
  // the dialog calls router.refresh(); every page here is dynamic, so nothing else to invalidate
  return { ok: true };
}

export async function deleteTxn(id: string, goTo: string, closingPassword?: string | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await deleteTransaction(db, companyId, id, override);
  } catch (e) {
    return toResult(e);
  }
  // no revalidate: re-rendering the page we're leaving would hit its own not-found mid-stream
  redirect(goTo.startsWith("/") && !goTo.startsWith("//") ? goTo : "/");
}

// settings (S43) -----------------------------------------------------------------

export async function saveCompanyInfo(input: Parameters<typeof updateCompanyInfo>[2]): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await updateCompanyInfo(db, companyId, input);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** the logo on invoice emails, PDFs and the customer's invoice page; the file comes as form data */
export async function saveLogo(form: FormData): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    const file = form.get("logo");
    if (!(file instanceof File) || file.size === 0) throw new UserError("Choose an image", "logo");
    if (file.size > LOGO_MAX_BYTES) throw new UserError("The logo must be 500 KB or smaller. Try a smaller PNG or JPEG.", "logo");
    await saveCompanyLogo(db, companyId, { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name });
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function deleteLogo(): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await removeCompanyLogo(db, companyId);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function saveAdvanced(input: Parameters<typeof updateAdvanced>[2]): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await updateAdvanced(db, companyId, input);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function saveClosing(input: { closingDate: string | null; password?: string }): Promise<ActionResult> {
  try {
    const { db, companyId } = await actionContext("manage_company");
    await setClosing(db, await getBaseDb(), companyId, input);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/settings");
  return { ok: true };
}

// register rows edited in place (S15) -------------------------------------------

/** add a row (txnId null) or change one in place; the register stays open and refreshes */
export async function saveRegisterRowAction(accountId: string, txnId: string | null, input: RowInput, closingPassword?: string | null, version?: number | null): Promise<ActionResult<{ id: string }>> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    const id = await saveRegisterRow(db, companyId, accountId, txnId, input, override, version);
    revalidatePath(`/accounting/accounts/${accountId}/register`);
    return { ok: true, data: { id } };
  } catch (e) {
    return toResult(e);
  }
}
