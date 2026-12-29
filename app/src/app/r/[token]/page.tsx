import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { publicProgram } from "@/lib/services/rewards";
import { JoinForm } from "./join-form";

export const metadata: Metadata = { title: "Rewards club", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const p = await publicProgram(await getBaseDb(), token);
  if (!p) return <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center"><h1 className="text-lg">Sign-ups are closed right now</h1><p className="mt-2 text-sm text-muted">Ask at the counter.</p></div>;
  const name = p.business.replace(/\.$/, "");
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 rounded-lg border border-border bg-bg p-5 sm:p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl">Join the {name} rewards club</h1>
        <p>Buy {p.punches_needed}, and the next one’s free: {p.reward}.</p>
        {p.birthday_enabled && <p className="text-sm text-muted">Plus {p.birthday_reward} for your birthday.</p>}
      </header>
      <JoinForm token={token} birthday={p.birthday_enabled ? `We’ll send ${p.birthday_reward}` : null} shops={p.shops} />
    </div>
  );
}

export default function JoinPage(props: { params: Promise<{ token: string }> }) {
  return (
    <main id="main" className="min-h-dvh bg-surface p-3 sm:p-6">
      <Suspense fallback={<div aria-busy="true" className="mx-auto h-[60dvh] max-w-md animate-pulse rounded-lg bg-surface-sunken" />}><View {...props} /></Suspense>
    </main>
  );
}
