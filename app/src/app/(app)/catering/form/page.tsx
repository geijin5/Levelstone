import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { appUrl } from "@/lib/auth/session";
import { formSettings } from "@/lib/services/catering-requests";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { FormSetup } from "./form-setup";

export const metadata: Metadata = { title: "Catering form for your website" };

async function Body() {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="set up the website form" back={{ href: "/catering", label: "Catering" }} />;
  const f = await formSettings(db, company.id);
  const base = appUrl();
  return <FormSetup settings={f} url={f ? `${base}/book/${f.token}` : null} origin={base} />;
}

export default function FormPage() {
  return (
    <>
      <PageHeader title="Catering form for your website" description="A “book us” form on your own website. Requests come to Catering, and you price and confirm them." />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body /></Suspense></PageBody>
    </>
  );
}
