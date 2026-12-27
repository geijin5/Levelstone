import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { publicFeedback } from "@/lib/services/feedback";
import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = { title: "Tell us what you think", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const p = await publicFeedback(await getBaseDb(), (await params).token);
  if (!p) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center shadow-card">
        <h1 className="text-lg">This page is closed</h1>
        <p className="mt-2 text-sm text-muted">Thanks for wanting to tell us. Ask at the counter, and we’ll be glad to hear it.</p>
      </div>
    );
  }
  return (
    <div className="mx-auto flex max-w-md flex-col gap-6 rounded-lg border border-border bg-bg p-6 shadow-card">
      <header>
        <h1 className="text-xl">{p.business}</h1>
        {p.shop && <p className="text-sm text-muted">{p.shop}</p>}
      </header>
      <FeedbackForm token={(await params).token} poll={p.poll} />
      <p className="text-xs text-muted">Your answers go only to {p.business.replace(/\.$/, "")}. A name and a way to reach you are optional, and only used to reply.</p>
    </div>
  );
}

export default function FeedbackPage(props: { params: Promise<{ token: string }> }) {
  return (
    <div className="min-h-dvh bg-surface">
      <main id="main" className="px-4 py-8 sm:py-12">
        <Suspense fallback={<div aria-busy="true" className="mx-auto h-[60dvh] max-w-md animate-pulse rounded-lg bg-surface-sunken" />}>
          <View {...props} />
        </Suspense>
      </main>
    </div>
  );
}
