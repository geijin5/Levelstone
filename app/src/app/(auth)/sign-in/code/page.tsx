import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { currentUser, safeNext, TICKET_COOKIE } from "@/lib/auth/session";
import { ticketUser } from "@/lib/auth/two-step";
import { AuthCard, CardSkeleton } from "../../card";
import { TwoStepForm } from "../../forms";

export const metadata: Metadata = { title: "Enter your code" };
type SP = Promise<{ next?: string }>;

/** the second step of signing in: only for someone who just did the first */
async function Body({ searchParams }: { searchParams: SP }) {
  await connection();
  const [sp, jar] = await Promise.all([searchParams, cookies()]);
  if (await currentUser()) redirect("/");
  if (!(await ticketUser(await getBaseDb(), jar.get(TICKET_COOKIE)?.value))) redirect("/sign-in");
  return (
    <AuthCard title="Enter your code" intro="Open the authenticator app on your phone and type the six digits it shows.">
      <TwoStepForm next={safeNext(sp.next)} />
    </AuthCard>
  );
}

export default function TwoStepPage({ searchParams }: { searchParams: SP }) {
  return <Suspense fallback={<CardSkeleton />}><Body searchParams={searchParams} /></Suspense>;
}
