import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { MailCheck } from "lucide-react";
import { outboxEnabled } from "@/lib/email/transport";
import { AuthCard, CardSkeleton } from "../card";

export const metadata: Metadata = { title: "Check your email" };
type SP = Promise<{ for?: string }>;

const COPY: Record<string, string> = {
  "sign-up": "If that address can be used, a confirmation link is on its way. Open it on this device to finish setting up.",
  "sign-in": "If there's an account for that address, a sign-in link is on its way. It works once, for 15 minutes.",
  reset: "If there's an account for that address, a reset link is on its way. It works for 30 minutes.",
};

async function Body({ searchParams }: { searchParams: SP }) {
  const { for: kind = "sign-in" } = await searchParams;
  await connection();
  return (
    <AuthCard title="Check your email">
      <div className="flex flex-col gap-4 text-sm">
        <MailCheck aria-hidden className="size-8 text-accent" />
        <p>{COPY[kind] ?? COPY["sign-in"]}</p>
        <p className="text-muted">Nothing after a few minutes? Check your spam folder, or <Link className="text-accent underline underline-offset-2" href={kind === "reset" ? "/forgot-password" : "/sign-in/link"}>try again</Link>.</p>
        {outboxEnabled() && process.env.NODE_ENV !== "production" && (
          <p className="rounded-md bg-surface-sunken p-3 text-xs">Running locally: email isn&rsquo;t sent. Open the <Link className="text-accent underline underline-offset-2" href="/dev/outbox">dev outbox</Link>.</p>
        )}
      </div>
    </AuthCard>
  );
}

export default function CheckEmailPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<CardSkeleton />}><Body searchParams={searchParams} /></Suspense>;
}
