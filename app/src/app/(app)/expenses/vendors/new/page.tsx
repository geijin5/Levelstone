import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listTerms } from "@/lib/services/lists";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { emptyAddress } from "../../../sales/customers/customer-form";
import { VendorForm } from "../vendor-form";

export const metadata: Metadata = { title: "New vendor" };

async function Form() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="add vendors" back={{ href: "/expenses/vendors", label: "Vendors" }} />;
  const terms = await listTerms(db, company.id);
  return (
    <PageBody>
      <VendorForm
        id={null}
        today={today}
        initial={{ displayName: "", companyName: "", givenName: "", familyName: "", emails: "", phone: "", address: emptyAddress, termsId: "", accountNo: "", track1099: false, notes: "" }}
        terms={terms}
        taxIdMasked={null}
      />
    </PageBody>
  );
}

export default function NewVendorPage() {
  return (
    <>
      <PageHeader title="New vendor" />
      <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form /></Suspense>
    </>
  );
}
