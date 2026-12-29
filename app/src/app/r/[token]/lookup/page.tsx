import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { appUrl } from "@/lib/auth/session";
import { publicProgram } from "@/lib/services/rewards";
import { FitFrame } from "@/app/book/[token]/request-form";
import { LookupForm } from "./lookup-form";

export const metadata: Metadata = { title: "Check your punches", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const p = await publicProgram(await getBaseDb(), token);
  if (!p) return <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center"><h1 className="text-lg">The rewards club is closed online right now</h1><p className="mt-2 text-sm text-muted">Ask at the counter.</p></div>;
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 rounded-lg border border-border bg-bg p-5 sm:p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl">Check your punches</h1>
        <p className="text-sm text-muted">{p.business.replace(/\.$/, "")} rewards club: buy {p.punches_needed}, and the next one’s free.</p>
      </header>
      <LookupForm token={token} joinUrl={`${appUrl()}/r/${token}`} />
      <FitFrame />
    </div>
  );
}

export default function LookupPage(props: { params: Promise<{ token: string }> }) {
  return (
    <main id="main" className="min-h-dvh bg-surface p-3 sm:p-6">
      <Suspense fallback={<div aria-busy="true" className="mx-auto h-64 max-w-md animate-pulse rounded-lg bg-surface-sunken" />}><View {...props} /></Suspense>
    </main>
  );
}
