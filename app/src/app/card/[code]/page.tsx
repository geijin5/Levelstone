import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { appUrl } from "@/lib/auth/session";
import { publicCard } from "@/lib/services/rewards";
import { qrSvg } from "@/lib/services/feedback";
import { StopEmails } from "./stop-emails";

export const metadata: Metadata = { title: "Rewards card", robots: { index: false, follow: false }, referrer: "no-referrer" };
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

async function View({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ new?: string }> }) {
  await connection();
  const [{ code }, sp] = await Promise.all([params, searchParams]);
  const c = await publicCard(await getBaseDb(), code);
  if (!c) return <div className="mx-auto max-w-sm rounded-lg border border-border bg-bg p-8 text-center"><h1 className="text-lg">That card isn’t here</h1><p className="mt-2 text-sm text-muted">Ask at the counter, or sign up again.</p></div>;
  const svg = await qrSvg(`${appUrl()}/card/${code}`);
  const name = c.business.replace(/\.$/, "");
  return (
    <div className="mx-auto flex max-w-sm flex-col gap-5">
      {sp.new && <div role="status" className="rounded-lg bg-success-subtle p-4 text-sm"><strong>You’re in!</strong> We’ve emailed you this card too. Add this page to your Home Screen so it’s always handy.</div>}
      <section aria-label="Your rewards card" className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-bg p-6 text-center shadow-sm">
        <div><p className="text-sm text-muted">{name} rewards</p><h1 className="text-2xl font-semibold">{c.first_name}</h1></div>
        {c.birthday && <p className="w-full rounded-lg bg-accent-subtle p-3 font-semibold">Happy birthday! {c.birthday.reward[0].toUpperCase() + c.birthday.reward.slice(1)} is on us, through {day(c.birthday.to)}.</p>}
        {c.free_waiting > 0 && <p className="w-full rounded-lg bg-success-subtle p-3 font-semibold">{c.free_waiting === 1 ? "A free treat is waiting" : `${c.free_waiting} free treats are waiting`}: {c.reward}.</p>}
        <div className="flex flex-wrap justify-center gap-2" role="img" aria-label={`${c.punches} of ${c.needed} punches`}>
          {Array.from({ length: c.needed }, (_, i) => (
            <span key={i} aria-hidden className={`flex size-9 items-center justify-center rounded-full border-2 text-sm font-semibold ${i < c.punches ? "border-accent bg-accent text-on-accent" : "border-border text-muted"}`}>{i < c.punches ? "✓" : i + 1}</span>
          ))}
        </div>
        <p className="text-sm">{c.needed - c.punches} more {c.needed - c.punches === 1 ? "visit" : "visits"} to {c.reward}.</p>
        <div className="w-56 rounded-lg bg-white p-3" aria-label="Your card’s code, for the counter to scan" role="img" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="text-xs text-muted">Show this at the counter each visit.</p>
      </section>
      {!c.enabled && <p className="text-center text-sm text-muted">The club is paused right now. Your punches are kept.</p>}
      <div className="flex flex-col items-center gap-1 text-xs text-muted">
        {c.emails_ok ? <StopEmails code={code} /> : <p>You won’t get emails from {name}.</p>}
      </div>
    </div>
  );
}

export default function CardPage(props: { params: Promise<{ code: string }>; searchParams: Promise<{ new?: string }> }) {
  return (
    <main id="main" className="min-h-dvh bg-surface p-4 sm:p-8">
      <Suspense fallback={<div aria-busy="true" className="mx-auto h-[70dvh] max-w-sm animate-pulse rounded-2xl bg-surface-sunken" />}><View {...props} /></Suspense>
    </main>
  );
}
