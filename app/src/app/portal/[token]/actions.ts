"use server";
import { redirect } from "next/navigation";
import { getBaseDb } from "@/lib/db/client";
import { portalInvoiceLink } from "@/lib/services/portal";

/** opens one of the customer's invoices on the usual invoice page (where they can pay it) */
export async function openPortalInvoice(token: string, invoiceId: string): Promise<{ message: string }> {
  const t = await portalInvoiceLink(await getBaseDb(), String(token).slice(0, 80), String(invoiceId).slice(0, 40));
  if (!t) return { message: "That invoice isn’t available. Reload the page." };
  redirect(`/pay/${t}`);
}
