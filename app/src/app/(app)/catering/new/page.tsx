import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { orderFormOptions } from "@/lib/catering-form-data";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { OrderForm } from "../order-form";
import { customerForRequest, getRequest } from "@/lib/services/catering-requests";

export const metadata: Metadata = { title: "New catering order" };

async function Body({ searchParams }: { searchParams: Promise<{ date?: string; request?: string }> }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const opts = await orderFormOptions(db, company.id, today);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : "";
  const req = sp.request && /^[0-9a-f-]{36}$/i.test(sp.request) ? await getRequest(db, company.id, sp.request) : null;
  const known = req ? await customerForRequest(db, company.id, req) : null;
  const shop = req?.location_id ?? (opts.locations.length === 1 ? opts.locations[0].id : "");
  return <OrderForm id={null} {...opts} requestId={req?.status === "new" ? req.id : null}
    newCustomer={req && !known ? { name: req.name, email: req.email ?? "", phone: req.phone ?? "" } : null}
    initial={{
      customerId: known ?? "", locationId: shop, title: req ? `${req.name}${req.guests ? `, ${req.guests} guests` : ""}` : "", eventDate: req?.event_date ?? date, startTime: req?.start_time ?? "",
      place: req?.place ?? "", guests: req?.guests ? String(req.guests) : "", notes: req?.details ?? "", deposit: "", lines: [{ itemId: "", description: "", qty: req?.guests ? String(req.guests) : "1", rate: "" }], stock: [],
    }} />;
}

export default function NewOrderPage({ searchParams }: { searchParams: Promise<{ date?: string; request?: string }> }) {
  return (
    <>
      <PageHeader title="New catering order" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
