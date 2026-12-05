import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthCard, CardSkeleton } from "../card";
import { SignUpForm } from "../forms";
import { SignedOutOnly } from "../signed-out-only";

export const metadata: Metadata = { title: "Create your account" };

export default function SignUpPage() {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <SignedOutOnly>
        <AuthCard title="Create your account" intro="Free during the beta. We’ll send one email to confirm it’s you. After that, you only get the emails you ask for, plus a note if your password changes.">
          <SignUpForm />
          <p className="mt-4 text-xs text-muted">
            By creating an account, you agree to the <Link href="/terms" className="underline underline-offset-4">terms</Link> and the <Link href="/privacy" className="underline underline-offset-4">privacy policy</Link>.
          </p>
        </AuthCard>
      </SignedOutOnly>
    </Suspense>
  );
}
