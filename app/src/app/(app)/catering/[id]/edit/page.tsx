import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { orderFormOptions } from "@/lib/catering-form-data";
import { getOrder } from "@/lib/services/catering";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { OrderForm } from "../../order-form";

export const metadata: Metadata = { title: "Edit catering order" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [o, opts] = await Promise.all([getOrder(db, company.id, id), orderFormOptions(db, company.id, today)]);
  if (!o) notFound();
  return <OrderForm id={o.id} {...opts} initial={{
    customerId: o.customer_id, locationId: o.location_id ?? "", title: o.title, eventDate: o.event_date, startTime: o.start_time ?? "", place: o.place ?? "", guests: o.guests ? String(o.guests) : "", notes: o.notes ?? "",
    deposit: o.deposit_cents ? (o.deposit_cents / 100).toFixed(2) : "", remindCustomer: o.remind_customer,
    lines: o.lines.length ? o.lines.map((l) => ({ itemId: l.item_id, description: l.description ?? "", qty: String(l.qty), rate: (l.rate_cents / 100).toFixed(2) })) : [{ itemId: "", description: "", qty: "1", rate: "" }],
    stock: o.stock.map((s) => ({ stockItemId: s.stock_item_id, qty: String(s.qty) })),
  }} />;
}

export default function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageHeader title="Edit catering order" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body params={params} /></Suspense></PageBody>
    </>
  );
}
