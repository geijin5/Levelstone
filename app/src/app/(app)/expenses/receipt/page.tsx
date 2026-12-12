import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { purchaseFormData } from "../form-data";
import { receiptReadingOn } from "@/lib/receipts/read";
import { ReceiptForm } from "./receipt-form";

export const metadata: Metadata = { title: "Snap a receipt" };
type SP = Promise<{ saved?: string }>;

/** a quick expense from a photo of the receipt: made for a phone */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="record expenses" back={{ href: "/expenses", label: "Expenses" }} />;
  const [data, sp] = await Promise.all([purchaseFormData(db, company.id, today), searchParams]);
  // the saved expense's id is the key, so every save starts an empty form
  return <ReceiptForm key={sp.saved ?? "new"} data={data} saved={!!sp.saved} canRead={receiptReadingOn()} />;
}

export default function ReceiptPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Snap a receipt" description="Take a photo of the receipt, fill in four things, and it’s an expense with the receipt attached" />
      <PageBody><Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
