import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { getBaseDb } from "@/lib/db/client";
import { deletionPlan } from "@/lib/auth/service";
import { APP_NAME } from "@/lib/brand";
import { Banner, Button, Card } from "@/components/ui";
import { ChangePasswordForm, DeleteAccountForm } from "@/app/(auth)/forms";
import { signOutEverywhereAction } from "@/app/(auth)/actions";
import { userDb } from "@/lib/db/core";
import { getCompany } from "@/lib/services/company";
import { getCompanySettings } from "@/lib/services/accounting";
import { can } from "@/lib/auth/permissions";
import { loadLogo, logoDataUrl } from "@/lib/services/logo";
import { IdleGuard } from "@/components/app/idle-guard";
import { INSTALLABLE } from "@/lib/pwa";
import { IdleForm } from "./idle-form";
import { TwoStepCard } from "./two-step";
import { twoStepStatus } from "@/lib/auth/two-step";
import { LogoUpload } from "@/components/app/logo-upload";

export const metadata: Metadata = { ...INSTALLABLE, title: "Your account" };

async function Body() {
  await connection();
  const user = await requireUser();
  const base = await getBaseDb();
  const [plan, company, twoStep] = await Promise.all([deletionPlan(base, user.id), getCompany(userDb(base, user.id)), twoStepStatus(base, user.id)]);
  const logo = company ? await loadLogo((await getCompanySettings(userDb(base, user.id), company.id))?.logo_path) : null;
  const logoUrl = logo ? logoDataUrl(logo) : null;
  return (
    <div className="flex flex-col gap-6">
      <Card title="Signed in as">
        <p className="text-sm">{user.email}</p>
      </Card>
      <Card title="Business logo">
        {!company ? (
          <p className="text-sm text-muted">Set up your books first, then add your logo here or in Settings.</p>
        ) : can(company.role, "manage_company") ? (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-muted">{company.name}’s logo goes on its invoice emails, receipts, PDFs and the page customers open to pay.</p>
            <LogoUpload logoUrl={logoUrl} />
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL; nothing for the image optimizer to do */}
            {logoUrl && <img src={logoUrl} alt={`${company.name} logo`} className="block h-auto max-h-16 w-auto max-w-[200px]" />}
            <p className="text-muted">{logoUrl ? "" : `${company.name} has no logo yet. `}Only an admin of {company.name} can change its logo.</p>
          </div>
        )}
      </Card>
      <Card title="Password"><ChangePasswordForm /></Card>
      <Card title="Two-step sign-in"><TwoStepCard {...twoStep} /></Card>
      <Card title="On your phone">
        <div className="flex flex-col gap-2 text-sm">
          <p className="text-muted">Put {APP_NAME} on your home screen and it opens like an app.</p>
          <p><strong>iPhone:</strong> open this page in Safari, tap Share, then Add to Home Screen.</p>
          <p><strong>Android:</strong> open this page in Chrome, tap the ⋮ menu, then Add to Home screen. Press and hold the icon to go straight to Snap a receipt.</p>
        </div>
      </Card>
      <Card title="Sign out when inactive"><IdleForm minutes={user.idleMinutes} /></Card>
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
        <p className="mt-1 mb-6 text-sm text-muted">Login, business logo, password and devices</p>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-bg" />}><Body /></Suspense>
        <Suspense fallback={null}><IdleGuard /></Suspense>
      </main>
    </div>
  );
}
