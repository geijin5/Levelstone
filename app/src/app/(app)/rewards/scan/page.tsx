import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { findMembers, rewardsProgram } from "@/lib/services/rewards";
import { EmptyState } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CardScanner } from "./card-scanner";
import { MemberSearch } from "../counter";

export const metadata: Metadata = { title: "Scan a rewards card" };

async function Body() {
  const { db, company } = await appContext();
  const p = await rewardsProgram(db, company.id);
  if (!p) return <EmptyState title="The rewards club isn’t on yet" body="The owner turns it on in Rewards." />;
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <CardScanner />
      <section aria-labelledby="find" className="flex flex-col gap-2">
        <h2 id="find" className="font-semibold">No card handy?</h2>
        <MemberSearch initial={await findMembers(db, company.id, "", 8)} />
      </section>
    </div>
  );
}

export default function ScanCardPage() {
  return (
    <>
      <PageHeader title="Scan a rewards card" description="Point the camera at the QR code on the customer’s phone." />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body /></Suspense></PageBody>
    </>
  );
}
