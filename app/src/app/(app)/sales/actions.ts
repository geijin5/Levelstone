"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db/client";
import { getCompany } from "@/lib/services/company";
import { createContact, createItem, UserError } from "@/lib/services/lists";
import { PostingError } from "@/lib/ledger/post";
import { createInvoice, createPayment, openInvoices, type InvoiceInput, type OpenInvoice, type PaymentInput } from "@/lib/services/transactions";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; message: string; field?: string };

async function ctx() {
  const db = await getDb();
  const company = await getCompany(db);
  if (!company) redirect("/setup");
  return { db, companyId: company.id };
}

/** turn validation and business errors into a message the form can show; anything else is a real bug */
function toResult(e: unknown): ActionResult<never> {
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof PostingError) return { ok: false, message: e.message };
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return { ok: false, message: i.message, field: String(i.path[0] ?? "") || undefined };
  }
  console.error(e);
  return { ok: false, message: "Something went wrong saving this. Nothing was recorded. Try again." };
}

export async function saveInvoice(input: InvoiceInput, then: "view" | "new" | "payment"): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await ctx();
    id = await createInvoice(db, companyId, input);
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
  const { db, companyId } = await ctx();
  return openInvoices(db, companyId, customerId);
}

export async function savePayment(input: PaymentInput): Promise<ActionResult> {
  let id: string;
  try {
    const { db, companyId } = await ctx();
    id = await createPayment(db, companyId, input);
  } catch (e) {
    return toResult(e);
  }
  redirect(`/sales/payments/${id}?saved=1`);
}
