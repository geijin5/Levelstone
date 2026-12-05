import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthCard, CardSkeleton } from "../card";
import { SignUpForm } from "../forms";
import { SignedOutOnly } from "../signed-out-only";
import { getBaseDb } from "@/lib/db/client";
import { betaPlaces } from "@/lib/beta";
import { BetaFullNotice } from "@/components/app/beta-full";

export const metadata: Metadata = { title: "Create your account" };

export default function SignUpPage() {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <SignedOutOnly>
        <SignUpOrFull />
      </SignedOutOnly>
    </Suspense>
  );
}

async function SignUpOrFull() {
  if ((await betaPlaces(await getBaseDb())).full) {
    return (
      <AuthCard title="The beta is full">
        <BetaFullNotice signedUp={false} />
        <p className="mt-6 text-sm text-muted">Already have an account? <Link href="/sign-in" className="text-accent underline underline-offset-4">Sign in</Link></p>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Create your account" intro="Free, with no card needed. We’ll send one email to confirm it’s you. After that, you only get the emails you ask for, plus a note if your password changes.">
      <SignUpForm />
      <p className="mt-4 text-xs text-muted">
        By creating an account, you agree to the <Link href="/terms" className="underline underline-offset-4">terms</Link> and the <Link href="/privacy" className="underline underline-offset-4">privacy policy</Link>.
      </p>
    </AuthCard>
  );
}
