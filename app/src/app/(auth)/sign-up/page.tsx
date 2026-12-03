import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, CardSkeleton } from "../card";
import { SignUpForm } from "../forms";
import { SignedOutOnly } from "../signed-out-only";

export const metadata: Metadata = { title: "Create your account" };

export default function SignUpPage() {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <SignedOutOnly>
        <AuthCard title="Create your account" intro="Free while you try it. We'll email you a link to confirm your address.">
          <SignUpForm />
        </AuthCard>
      </SignedOutOnly>
    </Suspense>
  );
}
