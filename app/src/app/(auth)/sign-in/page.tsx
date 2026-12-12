import type { Metadata } from "next";
import { Suspense } from "react";
import { Banner } from "@/components/ui";
import { safeNext } from "@/lib/auth/session";
import { AuthCard, CardSkeleton } from "../card";
import { SignInForm } from "../forms";
import { SignedOutOnly } from "../signed-out-only";

export const metadata: Metadata = { title: "Sign in" };
type SP = Promise<{ next?: string; deleted?: string; "signed-out"?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  return (
    <SignedOutOnly>
      <div className="flex flex-col gap-4">
        {sp.deleted && <Banner tone="success" title="Your account is deleted">We’ve emailed you a confirmation.</Banner>}
        {sp["signed-out"] === "everywhere" && <Banner tone="success" title="Signed out on every device" />}
        {sp["signed-out"] === "idle" && <Banner tone="info" title="You were signed out">Nothing happened for a while, so we signed you out to keep your books private.</Banner>}
        <AuthCard title="Sign in to your books" intro="Everything is where you left it.">
          <SignInForm next={safeNext(sp.next)} />
        </AuthCard>
      </div>
    </SignedOutOnly>
  );
}

export default function SignInPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<CardSkeleton />}><Body searchParams={searchParams} /></Suspense>;
}
