import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getDocStyle } from "@/lib/services/doc-style";
import { INVOICE_COLORS } from "@/lib/brand";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { StyleForm } from "./style-form";

export const metadata: Metadata = { title: "Invoice style" };

async function Body() {
  const { db, company } = await appContext();
  return <StyleForm initial={await getDocStyle(db, company.id)} colors={INVOICE_COLORS.map((c) => ({ ...c }))} canManage={can(company.role, "manage_company")} />;
}

export default function InvoiceStylePage() {
  return (
    <>
      <PageHeader title="Invoice style" description="Your colour, what shows, and a footer, on invoices, receipts, credit memos and statements" />
      <PageBody><Suspense fallback={<div aria-busy="true" className="h-96 animate-pulse bg-surface" />}><Body /></Suspense></PageBody>
    </>
  );
}
