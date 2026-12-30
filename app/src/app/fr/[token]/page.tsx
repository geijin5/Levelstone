import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { appUrl } from "@/lib/auth/session";
import { publicFlyer } from "@/lib/services/fundraisers";
import { qrSvg } from "@/lib/services/feedback";
import { PrintButton } from "@/components/app/print-button";

export const metadata: Metadata = { title: "Fundraiser night", robots: { index: false, follow: false }, referrer: "no-referrer" };

const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const f = await publicFlyer(await getBaseDb(), token);
  if (!f) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center shadow-card">
        <h1 className="text-lg">This flyer isn’t available</h1>
        <p className="mt-2 text-sm text-muted">Ask the group that shared it for the details.</p>
      </div>
    );
  }
  const business = f.business.replace(/\.$/, "");
  const qr = await qrSvg(`${appUrl()}/fr/${token}`);
  return (
    <article className="mx-auto flex max-w-xl flex-col items-center gap-5 rounded-lg border border-border bg-bg p-8 text-center shadow-card print:max-w-none print:border-0 print:shadow-none">
      <p className="text-sm font-semibold uppercase tracking-widest text-accent">Fundraiser night</p>
      <h1 className="text-3xl font-bold sm:text-4xl">Support {f.name}</h1>
      <p className="text-xl">Come to <strong>{business}</strong>{f.shop ? ` (${f.shop})` : ""} and <strong>{f.percent}%</strong> of sales go to {f.name}.</p>
      <div className="flex flex-col gap-1 rounded-lg bg-accent-subtle px-6 py-4">
        <p className="text-2xl font-semibold">{longDate(f.event_date)}</p>
        <p className="text-xl">{clock(f.start_time)} to {clock(f.end_time)}</p>
        {f.address && <p className="text-base text-muted">{f.address}</p>}
      </div>
      {f.note && <p className="text-lg whitespace-pre-wrap">{f.note}</p>}
      {f.past && <p className="text-sm text-muted">This night has passed. Thank you to everyone who came!</p>}
      {/* the QR code brings someone with a printed flyer back to this page, to share it */}
      <div className="size-36" role="img" aria-label="QR code for this flyer" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="text-xs text-muted">Every order counts, all evening: just come in. Sales are before tax and tips.</p>
      <span className="print:hidden"><PrintButton /></span>
    </article>
  );
}

export default function FlyerPage(props: { params: Promise<{ token: string }> }) {
  return (
    <div className="min-h-dvh bg-surface print:bg-bg">
      <main id="main" className="px-4 py-8 sm:py-12 print:p-0">
        <Suspense fallback={<div aria-busy="true" className="mx-auto h-[60dvh] max-w-xl animate-pulse rounded-lg bg-surface-sunken" />}>
          <View {...props} />
        </Suspense>
      </main>
    </div>
  );
}
