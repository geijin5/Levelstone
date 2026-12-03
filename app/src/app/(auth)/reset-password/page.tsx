import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard, CardSkeleton } from "../card";
import { ResetPasswordForm } from "../forms";

export const metadata: Metadata = { title: "Choose a new password" };
type SP = Promise<{ token?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const { token = "" } = await searchParams;
  return (
    <AuthCard title="Choose a new password" intro="Saving it signs you out everywhere else.">
      <ResetPasswordForm token={token} />
    </AuthCard>
  );
}

export default function ResetPasswordPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<CardSkeleton />}><Body searchParams={searchParams} /></Suspense>;
}
