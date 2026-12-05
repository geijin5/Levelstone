import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { Banner } from "@/components/ui";
import type { BookAccount } from "../connect-bank";
import { ResumeLink } from "./resume";

export const metadata: Metadata = { title: "Connecting your bank", referrer: "no-referrer" };

/** where a bank sends someone back after signing in on its own site (PLAID_REDIRECT_URI) */
async function Loaded() {
  const { db, company, today } = await appContext();
  if (!can(company.role, "write")) return <Banner tone="warning" title="Your role can’t connect banks">Ask an admin of these books.</Banner>;
  const r = await db.query<BookAccount>(
    `select a.id, a.name, a.account_type as type from accounts a left join bank_accounts b on b.account_id = a.id
      where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card') and b.connection_id is null order by a.account_type, a.name`,
    [company.id],
  );
  return <ResumeLink accounts={r.rows} today={today} />;
}

export default function OAuthReturnPage() {
  return (
    <>
      <PageHeader title="Connecting your bank" description="Back from your bank’s sign-in" />
      <PageBody><Suspense fallback={<TableSkeleton rows={2} />}><Loaded /></Suspense></PageBody>
    </>
  );
}
