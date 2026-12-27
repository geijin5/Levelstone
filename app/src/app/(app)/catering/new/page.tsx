import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { orderFormOptions } from "@/lib/catering-form-data";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { OrderForm } from "../order-form";

export const metadata: Metadata = { title: "New catering order" };

async function Body({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const opts = await orderFormOptions(db, company.id, today);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : "";
  return <OrderForm id={null} {...opts} initial={{ customerId: "", locationId: opts.locations.length === 1 ? opts.locations[0].id : "", title: "", eventDate: date, startTime: "", place: "", guests: "", notes: "", deposit: "", lines: [{ itemId: "", description: "", qty: "1", rate: "" }], stock: [] }} />;
}

export default function NewOrderPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  return (
    <>
      <PageHeader title="New catering order" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
