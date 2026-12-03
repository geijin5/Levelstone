import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { salesFormData } from "../../form-data";
import { InvoiceForm } from "../../invoices/new/invoice-form";

export const metadata: Metadata = { title: "New credit memo" };
type SP = Promise<{ customer?: string }>;

/** S26: lowers what a customer owes (a return, a discount after the fact). Applied to open invoices or kept as credit. */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const data = await salesFormData(db, company.id, today);
  return <InvoiceForm kind="credit" data={data} presetCustomerId={data.customers.some((c) => c.value === sp.customer) ? sp.customer! : null} savedNotice={null} />;
}

export default function NewCreditMemoPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded searchParams={searchParams} /></Suspense>;
}
