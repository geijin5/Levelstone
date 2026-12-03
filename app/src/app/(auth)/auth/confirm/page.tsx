import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, CardSkeleton } from "../../card";
import { ConfirmLinkForm } from "../../forms";

export const metadata: Metadata = { title: "Confirm" };
type SP = Promise<{ token?: string; kind?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const kind = sp.kind === "sign_in" ? "sign_in" : "verify_email";
  return (
    <AuthCard
      title={kind === "sign_in" ? "Sign in" : "Confirm your email"}
      intro={kind === "sign_in" ? "Press the button to sign in on this device." : "One click and you're in."}
    >
      <ConfirmLinkForm token={sp.token ?? ""} kind={kind} />
    </AuthCard>
  );
}

export default function ConfirmPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<CardSkeleton />}><Body searchParams={searchParams} /></Suspense>;
}
