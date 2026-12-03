import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { getBaseDb } from "@/lib/db/client";
import { deletionPlan } from "@/lib/auth/service";
import { Banner, Button, Card } from "@/components/ui";
import { ChangePasswordForm, DeleteAccountForm } from "@/app/(auth)/forms";
import { signOutEverywhereAction } from "@/app/(auth)/actions";

export const metadata: Metadata = { title: "Your account" };

async function Body() {
  await connection();
  const user = await requireUser();
  const plan = await deletionPlan(await getBaseDb(), user.id);
  return (
    <div className="flex flex-col gap-6">
      <Card title="Signed in as">
        <p className="text-sm">{user.email}</p>
      </Card>
      <Card title="Password"><ChangePasswordForm /></Card>
      <Card title="Devices">
        <div className="flex flex-col items-start gap-3 text-sm">
          <p className="text-muted">Lost a phone or used a shared computer? This signs out every device, including this one.</p>
          <form action={signOutEverywhereAction}><Button type="submit" variant="secondary">Sign out everywhere</Button></form>
        </div>
      </Card>
      <Card title="Delete your account">
        <div className="flex flex-col gap-4 text-sm">
          {plan.blocked.length > 0 ? (
            <Banner tone="warning" title={`You're the only admin of ${plan.blocked.map((c) => c.name).join(", ")}`}>
              Other people use those books. Make one of them an admin before you delete your account.
            </Banner>
          ) : (
            <p>
              This deletes your login right away.{" "}
              {plan.erase.length > 0 && <strong>It also permanently erases {plan.erase.map((c) => c.name).join(", ")}: every transaction, report and audit record. </strong>}
              {plan.leave.length > 0 && <>You&rsquo;ll be removed from {plan.leave.map((c) => c.name).join(", ")}; those books stay with the other members. </>}
              It can&rsquo;t be undone, so export anything you need to keep first.
            </p>
          )}
          <DeleteAccountForm disabled={plan.blocked.length > 0} />
        </div>
      </Card>
    </div>
  );
}

export default function AccountPage() {
  return (
    <div className="min-h-dvh bg-surface">
      <header className="flex h-topbar items-center gap-4 border-b border-border bg-bg px-4">
        <Link href="/" className="text-sm text-accent hover:underline">← Back to your books</Link>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-xl font-semibold">Your account</h1>
        <p className="mt-1 mb-6 text-sm text-muted">Login, password and devices</p>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-bg" />}><Body /></Suspense>
      </main>
    </div>
  );
}
