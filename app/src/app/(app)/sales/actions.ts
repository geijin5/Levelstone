"use server";
import { adjustInventory } from "@/lib/services/inventory";
import { linkFormFiles } from "@/lib/actions/form-files";
import { updatePayment, updateDeposit, type depositEdit } from "@/lib/services/payment-edit";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { createContact, createItem, UserError } from "@/lib/services/lists";
import { PostingError } from "@/lib/ledger/post";
import { createInvoice, createPayment, openInvoices, type InvoiceInput, type OpenInvoice, type PaymentInput } from "@/lib/services/transactions";
import { revalidatePath } from "next/cache";
import { getBaseDb } from "@/lib/db/client";
import { appUrl } from "@/lib/auth/session";
import { hit, LIMITS } from "@/lib/auth/rate-limit";
import {
  applyOpenCredits, closingOverride, createCreditMemo, createDeposit, createSalesReceipt, saveCustomer, saveItem, setCustomerActive, setItemActive,
  updateInvoice, type CustomerInput, type ItemInput, updateCreditMemo, updateSalesReceipt } from "@/lib/services/sales";
import { sendInvoice, sendPaymentReceipt, type ReceiptResult } from "@/lib/services/documents";
import { customerOpeningBalance, type OpeningInput } from "@/lib/services/opening-balances";
import type { z } from "zod";
import type { creditMemoInput, depositInput, invoiceUpdate, salesReceiptInput, sendInput } from "@/lib/services/sales";
import { convertEstimate, createEstimate, setEstimateStatus, updateEstimate, type EstimateInput } from "@/lib/services/estimates";


export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };

const ctx = (action: "read" | "write" = "write") => actionContext(action);

/** turn validation and business errors into a message the form can show; anything else is a real bug */
function toResult(e: unknown): ActionResult<never> {
  unstable_rethrow(e); // sign-in or setup redirects must reach Next, not the form
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof PostingError) return { ok: false, message: e.message };
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return { ok: false, message: i.message, field: i.path.join(".") || undefined };
  }
  console.error(e);
  return { ok: false, message: "That didn’t save, and nothing in your books changed. It’s safe to try again." };
}

/** `then: "draft"` saves a draft: kept, not posted, and shown on its page to finish later */
export async function saveInvoice(input: InvoiceInput, then: "view" | "new" | "payment" | "draft", files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await ctx();
    id = await createInvoice(db, companyId, input, { draft: then === "draft" });
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  if (then === "new") redirect(`/sales/invoices/new?saved=${id}`);
  if (then === "payment") redirect(`/sales/payments/new?customer=${input.customerId}`);
  redirect(`/sales/invoices/${id}?saved=1`);
}

export async function addCustomer(input: { displayName: string; email?: string }): Promise<ActionResult<{ id: string; label: string }>> {
  try {
    const { db, companyId } = await ctx();
    const id = await createContact(db, companyId, { kind: "customer", displayName: input.displayName, email: input.email || null });
    return { ok: true, data: { id, label: input.displayName.trim() } };
  } catch (e) {
    return toResult(e);
  }
}

export async function addItem(input: { name: string; rateCents: string | null; incomeAccountId: string; description?: string }): Promise<ActionResult<{ id: string; name: string; description: string | null; priceCents: string | null }>> {
  try {
    const { db, companyId } = await ctx();
    const name = input.name.trim();
    if (!name) throw new UserError("Enter a name", "name");
    const ok = await db.query(`select 1 from accounts where id = $1 and company_id = $2 and account_type in ('income','other_income')`, [input.incomeAccountId, companyId]);
    if (ok.rows.length === 0) throw new UserError("Choose an income account", "incomeAccountId");
    const price = input.rateCents == null || input.rateCents === "" ? undefined : Number(input.rateCents);
    if (price != null && (!Number.isFinite(price) || price < 0)) throw new UserError("Enter a price of zero or more", "rate");
    try {
      const id = await createItem(db, companyId, { name, type: "service", salesDescription: input.description?.trim() || undefined, unitPriceCents: price, incomeAccountId: input.incomeAccountId });
      return { ok: true, data: { id, name, description: input.description?.trim() || null, priceCents: price == null ? null : String(price) } };
    } catch (e) {
      if (String((e as Error).message).includes("items_name_unique")) throw new UserError("You already have a product or service with that name", "name");
      throw e;
    }
  } catch (e) {
    return toResult(e);
  }
}

export async function loadOpenInvoices(customerId: string): Promise<OpenInvoice[]> {
  const { db, companyId } = await ctx("read");
  return openInvoices(db, companyId, customerId);
}

/**
 * Saves a payment, then (when asked) emails the customer a receipt. The payment is saved either
 * way: a receipt that can't go out is reported on the payment's page, which can send it again.
 */
export async function savePayment(input: PaymentInput, opts: { emailReceipt?: boolean } = {}): Promise<ActionResult> {
  let id: string;
  let receipt: ReceiptResult["status"] | null = null;
  try {
    const { db, companyId, user } = await ctx();
    id = await createPayment(db, companyId, input);
    if (opts.emailReceipt) {
      try {
        await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
        receipt = (await sendPaymentReceipt(db, companyId, id, { replyTo: user.email })).status;
      } catch (e) {
        console.error("payment receipt failed", e);
        receipt = "failed";
      }
    }
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/payments/${id}?saved=1${receipt ? `&receipt=${receipt}` : ""}`);
}

/** emails a receipt for a saved payment again, from its page */
export async function emailReceipt(id: string): Promise<ActionResult<{ to: string[]; failed: string[] }>> {
  try {
    const { db, companyId, user } = await ctx();
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const r = await sendPaymentReceipt(db, companyId, id, { again: true, replyTo: user.email });
    revalidatePath(`/sales/payments/${id}`);
    if (r.status === "no_email") return { ok: false, message: "This customer has no email address. Add one to the customer, then send the receipt." };
    if (r.status !== "sent") return { ok: false, message: "The receipt couldn't be sent. Try again in a minute." };
    return { ok: true, data: { to: r.to, failed: r.failed } };
  } catch (e) {
    return toResult(e);
  }
}

/** the write context plus the closing-password override (checked with the owner connection) */
async function writeCtx(closingPassword?: string | null) {
  const c = await actionContext("write");
  const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
  return { ...c, override };
}

// customers (S17 S18) --------------------------------------------------------

export async function saveCustomerForm(id: string | null, input: CustomerInput, opening: OpeningInput = null): Promise<ActionResult> {
  let saved: string;
  try {
    const { db, companyId } = await ctx();
    // a new customer and what they already owed are one save: both or neither
    saved = await db.transaction(async (tx) => {
      const cid = await saveCustomer(tx, companyId, id, input);
      if (!id) await customerOpeningBalance(tx, companyId, cid, opening);
      return cid;
    });
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/customers/${saved}?saved=1`);
}

export async function changeCustomerActive(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await setCustomerActive(db, companyId, id, active);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/sales/customers/${id}`);
  return { ok: true };
}

export async function applyCustomerCredits(customerId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await applyOpenCredits(db, companyId, customerId);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/sales/customers/${customerId}`);
  return { ok: true };
}

// products and services (S19 S20) -------------------------------------------

export async function saveItemForm(id: string | null, input: ItemInput): Promise<ActionResult> {
  let saved: string;
  try {
    const { db, companyId } = await ctx();
    saved = await saveItem(db, companyId, id, input);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/products?saved=${saved}`);
}

export async function adjustStock(itemId: string, input: { date: string; newQty: string; memo?: string }): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await adjustInventory(db, companyId, itemId, input);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/sales/products/${itemId}/edit`);
  revalidatePath("/sales/products");
  return { ok: true };
}

export async function changeItemActive(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await setItemActive(db, companyId, id, active);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/sales/products");
  return { ok: true };
}

// invoice edit and send (S21) -------------------------------------------------

/** on a draft, `mode: "draft"` keeps it a draft; without it the draft is finished and posted */
export async function saveInvoiceEdit(id: string, input: z.input<typeof invoiceUpdate>, closingPassword?: string | null, version?: number | null, mode?: "draft" | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateInvoice(db, companyId, id, input, override, version, mode ?? undefined);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/invoices/${id}?saved=1`);
}

export async function emailInvoice(id: string, input: z.input<typeof sendInput>): Promise<ActionResult<{ to: string[]; failed: string[] }>> {
  try {
    const { db, companyId, user, today } = await ctx();
    await hit(await getBaseDb(), LIMITS.invoiceEmailPerCompany(companyId));
    const r = await sendInvoice(db, companyId, id, input, { appUrl: appUrl(), today, replyTo: user.email });
    revalidatePath(`/sales/invoices/${id}`);
    revalidatePath(`/sales/estimates/${id}`);
    return { ok: true, data: r };
  } catch (e) {
    return toResult(e);
  }
}

// sales receipt (S25), credit memo (S26), deposit (S37) ----------------------

export async function saveSalesReceipt(input: z.input<typeof salesReceiptInput>, then: "view" | "new", closingPassword?: string | null, files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createSalesReceipt(db, companyId, input, override);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  redirect(then === "new" ? `/sales/receipts/new?saved=${id}` : `/sales/receipts/${id}?saved=1`);
}

export async function saveCreditMemo(input: z.input<typeof creditMemoInput>, closingPassword?: string | null, files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createCreditMemo(db, companyId, input, override);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/credit-memos/${id}?saved=1`);
}

export async function saveDeposit(input: z.input<typeof depositInput>, closingPassword?: string | null): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createDeposit(db, companyId, input, override);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/deposits/${id}?saved=1`);
}

export async function saveSalesReceiptEdit(id: string, input: z.input<typeof salesReceiptInput>, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateSalesReceipt(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/receipts/${id}?saved=1`);
}

export async function saveCreditMemoEdit(id: string, input: z.input<typeof creditMemoInput>, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateCreditMemo(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/credit-memos/${id}?saved=1`);
}

export async function savePaymentEdit(id: string, input: PaymentInput, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updatePayment(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/payments/${id}?saved=1`);
}

export async function saveDepositEdit(id: string, input: z.input<typeof depositEdit>, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateDeposit(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/deposits/${id}?saved=1`);
}

// estimates (S23) --------------------------------------------------------------

export async function saveEstimate(input: EstimateInput, then: "view" | "new", files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await ctx();
    id = await createEstimate(db, companyId, input);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  redirect(then === "new" ? `/sales/estimates/new?saved=${id}` : `/sales/estimates/${id}?saved=1`);
}

export async function saveEstimateEdit(id: string, input: EstimateInput, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await updateEstimate(db, companyId, id, input, version);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/estimates/${id}?saved=1`);
}

export async function markEstimate(id: string, status: "pending" | "accepted" | "rejected"): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await setEstimateStatus(db, companyId, id, status);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/sales/estimates/${id}`);
  return { ok: true };
}

export async function convertToInvoice(id: string): Promise<ActionResult> {
  let invoiceId: string;
  try {
    const { db, companyId, today } = await ctx();
    invoiceId = await convertEstimate(db, companyId, id, today);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/invoices/${invoiceId}?saved=1&from=estimate`);
}
