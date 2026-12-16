import type { Metadata } from "next";
import { Suspense } from "react";
import { isUuid } from "@/lib/util/periods";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { salesFormData } from "../../../form-data";
import { InvoiceForm } from "../../../invoices/new/invoice-form";

export const metadata: Metadata = { title: "Edit estimate" };

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const back = { href: "/sales?type=estimate", label: "Estimates" };
  const view = { href: `/sales/estimates/${id}`, label: "Back to the estimate" };
  if (!isUuid(id)) return <Missing what="estimate" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change estimates" back={view} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "estimate") return <Missing what="estimate" back={back} />;
  if (t.status === "voided") return <Missing what="estimate" title="This estimate is void" back={view} body="A void estimate can't be changed. Create a new one instead." />;
  if (t.status === "closed") return <Missing what="estimate" title="This estimate is already an invoice" back={view} body="Change the invoice made from it instead." />;
  const data = await salesFormData(db, company.id, today);
  if (!data.customers.some((c) => c.value === t.contact.id)) data.customers.push({ value: t.contact.id, label: t.contact.display_name });
  return (
    <InvoiceForm
      kind="estimate"
      data={data}
      initial={{
        id: t.id,
        version: t.version,
        customerId: t.contact.id,
        termsId: null,
        txnDate: t.txn_date,
        dueDate: null,
        expiresOn: t.expires_on,
        docNumber: t.doc_number ?? "",
        memo: t.customer_memo ?? "",
        note: t.private_note ?? "",
        lines: t.lines.map((l) => ({ itemId: l.item_id, description: l.description ?? "", qty: l.qty ? String(Number(l.qty)) : "1", rateCents: l.rate_cents, taxable: l.taxable })),
        appliedCents: 0,
        discountPercent: t.discount_percent,
        discountCents: t.discount_cents,
        shippingCents: t.shipping_cents,
        taxCodeId: t.tax_code_id,
      }}
      presetCustomerId={null}
      savedNotice={null}
    />
  );
}

export default function EditEstimatePage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
