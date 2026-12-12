import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getBaseDb } from "@/lib/db/client";
import { userDb } from "@/lib/db/core";
import { requireUser } from "@/lib/auth/session";
import { signOutAction } from "@/app/(auth)/actions";
import { getCompany } from "@/lib/services/company";
import { SetupForm } from "./setup-form";
import { betaPlaces } from "@/lib/beta";
import { IdleGuard } from "@/components/app/idle-guard";
import { BetaFullNotice } from "@/components/app/beta-full";
import { Banner } from "@/components/ui/feedback";

import { ZONES } from "@/lib/util/calendar";
import { invitesFor, ROLE_INFO } from "@/lib/services/members";
import { JoinButton } from "@/app/invite/join-button";

export const metadata: Metadata = { title: "Set up your company" };


async function Gate() {
  await connection();
  const user = await requireUser();
  const base = await getBaseDb();
  if (await getCompany(userDb(base, user.id))) redirect("/");
  const [{ full }, invites] = await Promise.all([betaPlaces(base), invitesFor(base, user.email)]);
  return (
    <>
      {invites.length > 0 && (
        <section aria-labelledby="invites-h" className="mb-8 flex flex-col gap-4 rounded-lg border border-accent bg-accent-subtle p-4">
          <h2 id="invites-h" className="text-base font-semibold">You’ve been invited</h2>
          {invites.map((i) => (
            <div key={i.id} className="flex flex-col gap-2">
              <p className="text-sm">{i.invited_by ?? "Someone"} invited you to <strong>{i.company}</strong> as {ROLE_INFO[i.role].label}.</p>
              <JoinButton id={i.id} company={i.company} />
            </div>
          ))}
          <p className="text-xs text-muted">Or set up books of your own below.</p>
        </section>
      )}
      {full ? (
        <Banner tone="info" title="The beta is full">
          <BetaFullNotice signedUp />
        </Banner>
      ) : (
        <SetupForm zones={ZONES} defaultZone="America/New_York" />
      )}
      <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted">
        <span>Signed in as {user.email}</span>
        <form action={signOutAction}><button type="submit" className="text-accent hover:underline">Sign out</button></form>
        <Link href="/account" className="text-accent hover:underline">Account</Link>
      </div>
    </>
  );
}

export default function SetupPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-4 py-10">
      <h1 className="text-xl">Set up your books</h1>
      <p className="mt-1 mb-8 text-sm text-muted">Three questions, then you can send your first invoice. You can change all of this in Settings.</p>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-surface" />}>
        <Gate />
      </Suspense>
      <Suspense fallback={null}><IdleGuard /></Suspense>
    </main>
  );
}
