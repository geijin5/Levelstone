import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { bankAccounts } from "@/lib/services/banking";
import { findDuplicates, findTransferPairs, importFiles } from "@/lib/services/bank-cleanup";
import { EmptyState, buttonStyles, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { NoAccess } from "@/components/app/missing";
import { DuplicatesSection, MoveSection, TransfersSection } from "./cleanup";

export const metadata: Metadata = { title: "Clean up bank lines" };
type SP = Promise<{ account?: string }>;

/** Banking → Clean up: duplicates, lines in the wrong account, and transfers filed as two things */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="clean up bank lines" back={{ href: "/banking", label: "Banking" }} />;
  const sp = await searchParams;
  const accounts = (await bankAccounts(db, company.id)).filter((a) => a.bank_account_id);
  if (accounts.length === 0) {
    return <EmptyState icon={<Landmark />} title="Nothing to clean up" body="Once you’ve imported bank lines, this page finds duplicates and lines in the wrong account." action={<Link href="/banking" className={buttonStyles({ variant: "secondary" })}>Banking</Link>} />;
  }
  const current = (isUuid(sp.account) && accounts.find((a) => a.account_id === sp.account)) || accounts[0];
  const [dups, files, pairs, all] = await Promise.all([
    findDuplicates(db, company.id, current.account_id),
    importFiles(db, company.id, current.account_id),
    findTransferPairs(db, company.id, current.account_id),
    bankAccounts(db, company.id),
  ]);
  const others = all.filter((a) => a.account_id !== current.account_id).map((a) => ({ id: a.account_id, name: a.name }));

  return (
    <div className="flex flex-col gap-8">
      <nav aria-label="Accounts" className="flex flex-wrap gap-2">
        {accounts.map((a) => (
          <Link key={a.account_id} href={`/banking/cleanup?account=${a.account_id}`} aria-current={a.account_id === current.account_id ? "page" : undefined}
            className={cn("rounded-pill border px-3 py-1.5 text-sm font-semibold", a.account_id === current.account_id ? "border-accent bg-accent-subtle text-accent" : "border-border text-muted hover:text-fg")}>
            {a.name}
          </Link>
        ))}
      </nav>
      <DuplicatesSection key={`d-${current.account_id}`} accountName={current.name} dups={dups} />
      <MoveSection key={`m-${current.account_id}`} accountId={current.account_id} accountName={current.name} files={files} others={others} />
      <TransfersSection key={`t-${current.account_id}`} accountName={current.name} pairs={pairs} />
    </div>
  );
}

export default function CleanupPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Clean up bank lines" description="Find money that came in twice, lines in the wrong account, and transfers filed as two things. Nothing changes until you confirm."
        actions={<Link href="/banking" className={buttonStyles({ variant: "secondary" })}>Back to Banking</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
