import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { IMPORT_KINDS, type ImportKind } from "@/lib/import/fields";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Import from a spreadsheet" };
type SP = Promise<{ kind?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ company }, sp] = await Promise.all([appContext(), searchParams]);
  if (!can(company.role, "write")) return <NoAccess what="import lists" back={{ href: "/settings", label: "Settings" }} />;
  const kind = IMPORT_KINDS.includes(sp.kind as ImportKind) ? (sp.kind as ImportKind) : "customers";
  return <ImportForm initialKind={kind} />;
}

export default function ImportPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Import from a spreadsheet" description="Bring in customers, vendors or products from a CSV file, such as an export from your old software or a sheet you keep" />
      <PageBody><Suspense fallback={<div aria-busy="true" className="h-96 animate-pulse bg-surface" />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
