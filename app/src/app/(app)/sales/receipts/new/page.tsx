import type { Metadata } from "next";
import { Suspense } from "react";
import { isUuid } from "@/lib/util/periods";
import { appContext } from "@/lib/context";
import { salesFormData } from "../../form-data";
import { InvoiceForm } from "../../invoices/new/invoice-form";

export const metadata: Metadata = { title: "New sales receipt" };
type SP = Promise<{ customer?: string; saved?: string }>;

/** S25: a sale paid on the spot. Same line table as an invoice; money goes straight to a bank account or Payments to deposit. */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const data = await salesFormData(db, company.id, today);
  const savedNo = isUuid(sp.saved)
    ? (await db.query<{ doc_number: string }>(`select doc_number from transactions where id = $1 and company_id = $2`, [sp.saved, company.id])).rows[0]?.doc_number
    : null;
  return (
    <InvoiceForm
      key={isUuid(sp.saved) ? sp.saved : "new"}
      kind="receipt"
      data={data}
      presetCustomerId={data.customers.some((c) => c.value === sp.customer) ? sp.customer! : null}
      savedNotice={savedNo ? `Sales receipt ${savedNo} saved. Here's a fresh one.` : null}
    />
  );
}

export default function NewSalesReceiptPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded searchParams={searchParams} /></Suspense>;
}
