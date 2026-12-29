import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { publicForm } from "@/lib/services/catering-requests";
import { RequestForm, FitFrame } from "./request-form";

export const metadata: Metadata = { title: "Catering request", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const f = await publicForm(await getBaseDb(), token);
  if (!f) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center">
        <h1 className="text-lg">Requests are closed online</h1>
        <p className="mt-2 text-sm text-muted">Call or message the shop to ask about catering.</p>
      </div>
    );
  }
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5 rounded-lg border border-border bg-bg p-5 sm:p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl">Book {f.business.replace(/\.$/, "")} for your event</h1>
        <p className="text-sm text-muted">Tell us about it and we’ll get back to you with a price. Nothing is booked until we confirm.</p>
        {f.note && <p className="mt-1 rounded-md bg-surface px-3 py-2 text-sm whitespace-pre-wrap">{f.note}</p>}
      </header>
      <RequestForm token={token} today={f.today} shops={f.shops} booked={f.show_booked ? f.booked : null} />
    </div>
  );
}

export default function BookPage(props: { params: Promise<{ token: string }> }) {
  return (
    <main id="main" className="p-3 sm:p-6">
      <FitFrame />
      <Suspense fallback={<div aria-busy="true" className="mx-auto h-[60dvh] max-w-xl animate-pulse rounded-lg bg-surface-sunken" />}>
        <View {...props} />
      </Suspense>
    </main>
  );
}
