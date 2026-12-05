import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listPaymentMethods, listTerms } from "@/lib/services/lists";
import { getCustomer } from "@/lib/services/sales";
import { Missing, NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CustomerForm, emptyAddress } from "../../customer-form";

export const metadata: Metadata = { title: "Edit customer" };

async function Form({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const back = { href: "/sales/customers", label: "Customers" };
  if (!isUuid(id)) return <Missing what="customer" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change customers" back={{ href: `/sales/customers/${id}`, label: "Back to the customer" }} />;
  const [c, terms, methods] = await Promise.all([getCustomer(db, company.id, id, today), listTerms(db, company.id), listPaymentMethods(db, company.id)]);
  if (!c) return <Missing what="customer" back={back} />;
  const addr = (a: Record<string, string>) => ({ ...emptyAddress, ...a });
  const same = JSON.stringify(addr(c.billing_address)) === JSON.stringify(addr(c.shipping_address)) || Object.values(c.shipping_address ?? {}).every((x) => !x);
  return (
    <>
      <PageHeader title={`Edit ${c.display_name}`} />
      <PageBody>
        <CustomerForm
          id={c.id}
          initial={{
            displayName: c.display_name, companyName: c.company_name ?? "", givenName: c.given_name ?? "", familyName: c.family_name ?? "",
            emails: c.emails.join(", "), phone: c.phone ?? "", billing: addr(c.billing_address), shipping: addr(c.shipping_address), sameAsBilling: same,
            termsId: c.terms_id ?? "", paymentMethodId: c.payment_method_id ?? "", notes: c.notes ?? "",
            exempt: !c.taxable, exemptionReason: c.tax_exemption_reason ?? "", exemptionDetails: c.tax_exemption_details ?? "",
          }}
          terms={terms}
          methods={methods}
        />
      </PageBody>
    </>
  );
}

export default function EditCustomerPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form {...props} /></Suspense>;
}
