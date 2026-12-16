import type { Metadata } from "next";
import { Suspense } from "react";
import { isUuid } from "@/lib/util/periods";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { salesFormData } from "../../../form-data";
import { InvoiceForm } from "../../new/invoice-form";

export const metadata: Metadata = { title: "Edit invoice" };

async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const back = { href: "/sales", label: "Sales" };
  if (!isUuid(id)) return <Missing what="invoice" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change invoices" back={{ href: `/sales/invoices/${id}`, label: "Back to the invoice" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "invoice") return <Missing what="invoice" back={back} />;
  if (t.status === "voided") return <Missing what="invoice" title="This invoice is void" back={{ href: `/sales/invoices/${id}`, label: "Back to the invoice" }} body="A void invoice can't be changed. Create a new one instead." />;
  const data = await salesFormData(db, company.id, today);
  // the customer may since have been made inactive; keep them choosable on their own invoice
  if (!data.customers.some((c) => c.value === t.contact.id)) data.customers.push({ value: t.contact.id, label: t.contact.display_name });
  return (
    <InvoiceForm
      data={data}
      initial={{
        id: t.id,
        version: t.version,
        customerId: t.contact.id,
        termsId: t.terms_id,
        txnDate: t.txn_date,
        dueDate: t.due_date,
        docNumber: t.doc_number ?? "",
        memo: t.customer_memo ?? "",
        note: t.private_note ?? "",
        lines: t.lines.map((l) => ({ itemId: l.item_id, description: l.description ?? "", qty: l.qty ? String(Number(l.qty)) : "1", rateCents: l.rate_cents, taxable: l.taxable })),
        // a draft has no balance yet, and nothing paid
        appliedCents: t.status === "draft" ? 0 : t.total_cents - t.balance_cents,
        draft: t.status === "draft",
        docTitle: t.doc_title,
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

export default function EditInvoicePage(props: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}>
      <Loaded {...props} />
    </Suspense>
  );
}
