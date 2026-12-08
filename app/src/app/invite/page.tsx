import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { getBaseDb } from "@/lib/db/client";
import { currentUser } from "@/lib/auth/session";
import { signOutAction } from "@/app/(auth)/actions";
import { inviteByToken, ROLE_INFO } from "@/lib/services/members";
import { Banner, buttonStyles } from "@/components/ui";
import { JoinButton } from "./join-button";

export const metadata: Metadata = { title: "Join a company", robots: { index: false } };
type SP = Promise<{ token?: string }>;

/** where the invitation email's link lands: who invited you, to what, and one button to join */
async function Invite({ searchParams }: { searchParams: SP }) {
  await connection();
  const { token = "" } = await searchParams;
  const [inv, user] = await Promise.all([inviteByToken(await getBaseDb(), token), currentUser()]);
  if (!inv || inv.accepted || inv.expired) {
    return (
      <Banner tone="warning" title={inv?.accepted ? "This invitation was already used" : inv?.expired ? "This invitation has expired" : "This invitation link doesn’t work"}>
        Ask whoever invited you to send a new one{inv?.accepted ? ", or sign in if you already joined" : ""}. <Link href="/sign-in" className="underline underline-offset-2">Sign in</Link>
      </Banner>
    );
  }
  const role = ROLE_INFO[inv.role];
  const here = `/invite?token=${encodeURIComponent(token)}`;
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm">
        {inv.invited_by ?? "Someone"} invited <strong>{inv.email}</strong> to work on the books for <strong>{inv.company}</strong> as <strong>{role.label}</strong>.
      </p>
      <p className="text-sm text-muted">{role.label}: {role.help}</p>
      {!user ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">Sign in with {inv.email} to accept. New here? Create a free account with that address; once you’ve confirmed it, the invitation is waiting for you.</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/sign-in?next=${encodeURIComponent(here)}`} className={buttonStyles()}>Sign in</Link>
            <Link href="/sign-up" className={buttonStyles({ variant: "secondary" })}>Create an account</Link>
          </div>
        </div>
      ) : user.email.toLowerCase() !== inv.email.toLowerCase() ? (
        <Banner tone="warning" title={`You’re signed in as ${user.email}`}>
          This invitation is for {inv.email}. Sign out, then sign in with that address to accept it.
          <form action={signOutAction} className="mt-2"><button type="submit" className="underline underline-offset-2">Sign out</button></form>
        </Banner>
      ) : (
        <JoinButton id={inv.id} company={inv.company} />
      )}
    </div>
  );
}

export default function InvitePage({ searchParams }: { searchParams: SP }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-4 py-10">
      <section className="rounded-lg border border-border bg-bg p-6 shadow-sm sm:p-8" aria-labelledby="invite-title">
        <h1 id="invite-title" className="text-xl font-semibold">You’re invited</h1>
        <div className="mt-6">
          <Suspense fallback={<div className="h-40 animate-pulse rounded-lg bg-surface" />}><Invite searchParams={searchParams} /></Suspense>
        </div>
      </section>
    </main>
  );
}
