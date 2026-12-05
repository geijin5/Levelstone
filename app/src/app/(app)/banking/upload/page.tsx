import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { bankAccounts } from "@/lib/services/banking";
import { EmptyState, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Upload a bank statement" };
type SP = Promise<{ account?: string }>;

/** S07: bring in a statement file from the bank */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="upload bank statements" back={{ href: "/banking", label: "Banking" }} />;
  const sp = await searchParams;
  const accounts = await bankAccounts(db, company.id);
  if (accounts.length === 0) {
    return (
      <EmptyState icon={<Landmark />} title="Add a bank account first" body="Statements are imported into a bank or credit card account on your chart of accounts."
        action={<Link href="/accounting/accounts/new" className={buttonStyles()}>Add an account</Link>} />
    );
  }
  const chosen = isUuid(sp.account) && accounts.some((a) => a.account_id === sp.account) ? sp.account! : null;
  return <UploadForm accounts={accounts.map((a) => ({ id: a.account_id, name: a.name, isCard: a.account_type === "credit_card", lastImport: a.last_import }))} accountId={chosen} />;
}

export default function UploadPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Upload a bank statement" description="CSV, QFX, OFX or .qbo, downloaded from your bank's website" />
      <PageBody>
        <Suspense fallback={<div role="status" aria-busy="true" aria-label="Loading" className="h-96 animate-pulse rounded-lg bg-surface" />}><Loaded searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
