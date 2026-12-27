import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { appUrl } from "@/lib/auth/session";
import { feedbackPages, qrSvg } from "@/lib/services/feedback";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { PrintButton } from "@/components/app/print-button";

export const metadata: Metadata = { title: "QR cards" };

async function Body() {
  const { db, company } = await appContext();
  const pages = (await feedbackPages(db, company.id)).filter((p) => p.enabled);
  const base = appUrl();
  const cards = await Promise.all(pages.map(async (p) => ({ ...p, svg: await qrSvg(`${base}/f/${p.token}`) })));
  return (
    <div className="flex flex-col gap-4">
      <div className="print:hidden"><PrintButton /></div>
      <div className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">
        {cards.map((c) => (
          <div key={c.id} className="flex break-inside-avoid flex-col items-center gap-3 rounded-xl border-2 border-border p-6 text-center">
            <p className="text-2xl font-semibold">Tell us what you think!</p>
            <p className="text-base">Vote for next week’s flavor and rate your visit</p>
            <div className="w-56 bg-white p-2" dangerouslySetInnerHTML={{ __html: c.svg }} role="img" aria-label={`QR code for ${c.location ?? company.name}`} />
            <p className="text-sm">Point your phone’s camera here</p>
            <p className="text-sm font-semibold">{company.name}{c.location ? ` · ${c.location}` : ""}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PrintPage() {
  return (
    <>
      <PageHeader title="QR cards" description={<span className="print:hidden">One card for each shop’s counter. Print on card stock, or save as a PDF for a print shop.</span>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={2} />}><Body /></Suspense></PageBody>
    </>
  );
}
