import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listTerms } from "@/lib/services/lists";
import { getVendor } from "@/lib/services/purchases";
import { Missing, NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { emptyAddress } from "../../../../sales/customers/customer-form";
import { VendorForm } from "../../vendor-form";

export const metadata: Metadata = { title: "Edit vendor" };

async function Form({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const back = { href: "/expenses/vendors", label: "Vendors" };
  if (!isUuid(id)) return <Missing what="vendor" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change vendors" back={{ href: `/expenses/vendors/${id}`, label: "Back to the vendor" }} />;
  const [v, terms] = await Promise.all([getVendor(db, company.id, id, today), listTerms(db, company.id)]);
  if (!v) return <Missing what="vendor" back={back} />;
  return (
    <>
      <PageHeader title={`Edit ${v.display_name}`} />
      <PageBody>
        <VendorForm
          id={v.id}
          initial={{
            displayName: v.display_name, companyName: v.company_name ?? "", givenName: v.given_name ?? "", familyName: v.family_name ?? "",
            emails: v.emails.join(", "), phone: v.phone ?? "", address: { ...emptyAddress, ...v.address }, termsId: v.terms_id ?? "",
            accountNo: v.account_no ?? "", track1099: v.track_1099, notes: v.notes ?? "",
          }}
          terms={terms}
          taxIdMasked={v.tax_id_masked}
        />
      </PageBody>
    </>
  );
}

export default function EditVendorPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={6} /></PageBody>}><Form {...props} /></Suspense>;
}
