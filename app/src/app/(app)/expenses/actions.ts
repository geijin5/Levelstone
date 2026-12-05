"use server";
import { linkFormFiles } from "@/lib/actions/form-files";
import { redirect } from "next/navigation";
import { updateBillPayment, type billPaymentEdit } from "@/lib/services/payment-edit";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { actionContext } from "@/lib/context";
import { getBaseDb } from "@/lib/db/client";
import { closingOverride } from "@/lib/services/accounting";
import { createContact, UserError } from "@/lib/services/lists";
import { saveItem } from "@/lib/services/sales";
import {
  updatePurchase, updateMoneyIn, type EditablePurchase, type moneyInInput,
  applyVendorCredits, createBill, createExpense, createVendorCredit, payBills, saveVendor, setVendorActive,
  type billInput, type expenseInput, type payBillsInput, type vendorCreditInput, type VendorInput,
} from "@/lib/services/purchases";
import { toResult, type ActionResult } from "@/lib/actions/result";
import { vendorOpeningBalance, type OpeningInput } from "@/lib/services/opening-balances";

const ctx = () => actionContext("write");
async function writeCtx(closingPassword?: string | null) {
  const c = await actionContext("write");
  const override = await closingOverride(await getBaseDb(), c.companyId, closingPassword);
  return { ...c, override };
}

// vendors (S28 S29) ----------------------------------------------------------

export async function saveVendorForm(id: string | null, input: VendorInput, opening: OpeningInput = null): Promise<ActionResult> {
  let saved: string;
  try {
    const { db, companyId } = await ctx();
    // a new vendor and what you already owed them are one save: both or neither
    saved = await db.transaction(async (tx) => {
      const vid = await saveVendor(tx, companyId, id, input);
      if (!id) await vendorOpeningBalance(tx, companyId, vid, opening);
      return vid;
    });
  } catch (e) {
    return toResult(e);
  }
  redirect(`/expenses/vendors/${saved}?saved=1`);
}

export async function changeVendorActive(id: string, active: boolean): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await setVendorActive(db, companyId, id, active);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/expenses/vendors/${id}`);
  return { ok: true };
}

export async function applyVendorCreditsAction(vendorId: string): Promise<ActionResult> {
  try {
    const { db, companyId } = await ctx();
    await applyVendorCredits(db, companyId, vendorId);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath(`/expenses/vendors/${vendorId}`);
  return { ok: true };
}

/** quick add from a purchase form: just the name */
export async function addVendor(displayName: string): Promise<ActionResult<{ id: string; label: string }>> {
  try {
    const { db, companyId } = await ctx();
    const name = displayName.trim();
    if (!name) throw new UserError("Enter a name", "displayName");
    const id = await createContact(db, companyId, { kind: "vendor", displayName: name });
    return { ok: true, data: { id, label: name } };
  } catch (e) {
    return toResult(e);
  }
}

/** quick add of something you buy: name, cost and expense account */
export async function addPurchaseItem(input: { name: string; costCents: string | null; expenseAccountId: string }): Promise<ActionResult<{ id: string; name: string; description: string | null; costCents: string | null }>> {
  try {
    const { db, companyId } = await ctx();
    const id = await saveItem(db, companyId, null, { itemType: "non_inventory", name: input.name, purchaseCostCents: input.costCents || null, expenseAccountId: input.expenseAccountId || null });
    return { ok: true, data: { id, name: input.name.trim(), description: null, costCents: input.costCents || null } };
  } catch (e) {
    return toResult(e);
  }
}

// bill (S30), expense (S32), vendor credit (S33), pay bills (S31) -------------

export async function saveBill(input: z.input<typeof billInput>, then: "view" | "new", closingPassword?: string | null, files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createBill(db, companyId, input, override);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  redirect(then === "new" ? `/expenses/bills/new?saved=${id}` : `/expenses/bills/${id}?saved=1`);
}

export async function saveExpense(input: z.input<typeof expenseInput>, then: "view" | "new", closingPassword?: string | null, files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createExpense(db, companyId, input, override);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  redirect(then === "new" ? `/expenses/expenses/new?saved=${id}` : `/expenses/expenses/${id}?saved=1`);
}

export async function saveVendorCredit(input: z.input<typeof vendorCreditInput>, closingPassword?: string | null, files: string[] = []): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    id = await createVendorCredit(db, companyId, input, override);
    await linkFormFiles(db, companyId, files, id);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/expenses/vendor-credits/${id}?saved=1`);
}

export async function savePayBills(input: z.input<typeof payBillsInput>, closingPassword?: string | null): Promise<ActionResult> {
  let made: string[];
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    made = await payBills(db, companyId, input, override);
  } catch (e) {
    return toResult(e);
  }
  // one payment: show it; several (one per vendor) or credits only: back to the list with a note
  redirect(made.length === 1 ? `/expenses/bill-payments/${made[0]}?saved=1` : `/expenses?type=bill_payment&paid=${made.length}`);
}

const VIEW: Record<EditablePurchase, string> = { bill: "bills", expense: "expenses", vendor_credit: "vendor-credits" };

/** save changes to a bill, expense (check, card charge) or vendor credit */
export async function updatePurchaseAction(id: string, kind: EditablePurchase, input: unknown, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updatePurchase(db, companyId, id, kind, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/expenses");
  redirect(`/expenses/${VIEW[kind]}/${id}?saved=1`);
}

/** change money in from a bank line, split by category: a card credit, or a bank deposit filed from the statement */
export async function saveMoneyInEdit(id: string, input: z.input<typeof moneyInInput>, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  let type: string | undefined;
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateMoneyIn(db, companyId, id, input, override, version);
    type = (await db.query<{ txn_type: string }>(`select txn_type from transactions where id = $1 and company_id = $2`, [id, companyId])).rows[0]?.txn_type;
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/expenses");
  redirect(type === "deposit" ? `/sales/deposits/${id}?saved=1` : `/expenses/expenses/${id}?saved=1`);
}

/** change a saved bill payment */
export async function saveBillPaymentEdit(id: string, input: z.input<typeof billPaymentEdit>, closingPassword?: string | null, version?: number | null): Promise<ActionResult> {
  try {
    const { db, companyId, override } = await writeCtx(closingPassword);
    await updateBillPayment(db, companyId, id, input, override, version);
  } catch (e) {
    return toResult(e);
  }
  revalidatePath("/expenses");
  redirect(`/expenses/bill-payments/${id}?saved=1`);
}
