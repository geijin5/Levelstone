import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listPaymentMethods, listTerms } from "@/lib/services/lists";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CustomerForm, emptyAddress } from "../customer-form";

export const metadata: Metadata = { title: "New customer" };

async function Form() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="add customers" back={{ href: "/sales/customers", label: "Customers" }} />;
  const [terms, methods] = await Promise.all([listTerms(db, company.id), listPaymentMethods(db, company.id)]);
  return (
    <PageBody>
      <CustomerForm
        id={null}
        today={today}
        initial={{ displayName: "", companyName: "", givenName: "", familyName: "", emails: "", phone: "", billing: emptyAddress, shipping: emptyAddress, sameAsBilling: true, termsId: "", paymentMethodId: "", notes: "", exempt: false, exemptionReason: "", exemptionDetails: "" }}
        terms={terms}
        methods={methods}
      />
    </PageBody>
  );
}

export default function NewCustomerPage() {
  return (
    <>
      <PageHeader title="New customer" />
      <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form /></Suspense>
    </>
  );
}
