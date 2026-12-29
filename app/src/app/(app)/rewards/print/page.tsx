import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { appUrl } from "@/lib/auth/session";
import { rewardsProgram } from "@/lib/services/rewards";
import { qrSvg } from "@/lib/services/feedback";
import { EmptyState } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PrintButton } from "@/components/app/print-button";

export const metadata: Metadata = { title: "Rewards counter card" };

async function Body() {
  const { db, company } = await appContext();
  const p = await rewardsProgram(db, company.id);
  if (!p) return <EmptyState title="The rewards club isn’t on yet" body="Turn it on in Rewards first." />;
  const svg = await qrSvg(`${appUrl()}/r/${p.token}`);
  const card = (k: number) => (
    <div key={k} className="flex break-inside-avoid flex-col items-center gap-3 rounded-xl border-2 border-border p-6 text-center">
      <p className="text-2xl font-semibold">Join our rewards club!</p>
      <p className="text-base">Buy {p.punches_needed}, get {p.reward} free{p.birthday_enabled ? `, plus ${p.birthday_reward} on your birthday` : ""}.</p>
      <div className="w-56 bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} role="img" aria-label="QR code for the sign-up page" />
      <p className="text-sm">Point your phone’s camera here. Your card lives on your phone.</p>
      <p className="text-sm font-semibold">{company.name}</p>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="print:hidden"><PrintButton /></div>
      <div className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">{[0, 1].map(card)}</div>
    </div>
  );
}

export default function PrintRewardsPage() {
  return (
    <>
      <PageHeader title="Rewards counter card" description={<span className="print:hidden">Two to a page, one for each counter. Print on card stock.</span>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={2} />}><Body /></Suspense></PageBody>
    </>
  );
}
