import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { appContext } from "@/lib/context";
import { APP_NAME } from "@/lib/brand";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { getPaymentAccount, paymentState, refreshPaymentAccount, stripeConfigured } from "@/lib/payments/connect";
import { Banner, Card, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AcceptOnlineToggle, SetupButton } from "./payments-controls";

export const metadata: Metadata = { title: "Card payments" };
type SP = Promise<{ stripe?: string }>;

/** Settings → Card payments: connect this business's own Stripe account so customers can pay invoices by card */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { company } = await appContext();
  const sp = await searchParams;
  const base = await getBaseDb();
  const isAdmin = can(company.role, "manage_company");

  if (!stripeConfigured()) {
    return (
      <Banner tone="info" title="Card payments aren’t switched on here yet">
        Whoever runs this {APP_NAME} needs to add their Stripe keys first. Until then, invoices tell customers to pay the way you’ve agreed.
      </Banner>
    );
  }

  const stored = await getPaymentAccount(base, company.id);
  // back from Stripe's setup: ask Stripe where it stands now rather than wait for the webhook
  const fresh = stored && (sp.stripe === "back" || sp.stripe === "retry")
    ? await refreshPaymentAccount(base, company.id).then((a) => ({ a, failed: false }), () => ({ a: stored, failed: true }))
    : { a: stored, failed: false };
  const acct = fresh.a;
  const checkFailed = fresh.failed;
  const state = paymentState(acct);

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      {checkFailed && <Banner tone="warning" title="Couldn’t check with Stripe just now">What you see may be a few minutes behind. Reload the page to try again.</Banner>}
      {state === "ready" && <Banner tone="success" title="You’re taking card payments">Invoices you send have a Pay button. Payments show up in your books on their own.</Banner>}
      {state === "incomplete" && (
        <Banner tone="warning" title="Stripe needs a few more details">
          {acct?.details_submitted ? "Stripe is checking what you sent. That usually takes a few minutes, sometimes a day or two." : "Finish Stripe’s setup to start taking payments. It picks up where you left off."}
        </Banner>
      )}

      <Card title={<span className="flex items-center gap-2"><CreditCard aria-hidden className="size-4" />Get paid by card</span>}>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
          <li>Customers pay from the invoice link you send, by card or any other way you switch on in Stripe.</li>
          <li>The money goes to your own Stripe account and on to your bank. Stripe charges its usual processing fees; {APP_NAME} takes nothing.</li>
          <li>Each payment is recorded against its invoice for you, into <span className="font-semibold">Card processor clearing</span>. When Stripe pays out to your bank, file that deposit in Banking as a transfer from Card processor clearing.</li>
          <li>Refunds and disputes are handled in your Stripe dashboard. Record a refund in your books when you give one.</li>
        </ul>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!isAdmin ? (
            <p className="text-sm text-muted">Only an admin of these books can set this up.</p>
          ) : state === "none" ? (
            <SetupButton label="Set up with Stripe" />
          ) : state === "incomplete" ? (
            <SetupButton label="Continue Stripe setup" />
          ) : (
            <a href="https://dashboard.stripe.com/" target="_blank" rel="noreferrer" className={buttonStyles({ variant: "secondary" })}>Open your Stripe dashboard</a>
          )}
        </div>
      </Card>

      {state === "ready" && acct && (
        <Card title="On your invoices">
          {isAdmin ? <AcceptOnlineToggle on={acct.accept_online} /> : <p className="text-sm">{acct.accept_online ? "Invoices show a Pay button." : "The Pay button is off."}</p>}
          {!acct.payouts_enabled && <p className="mt-3 text-sm text-warning">Stripe hasn’t switched on payouts to your bank yet. Payments wait in Stripe until it does.</p>}
        </Card>
      )}
      <p className="text-sm text-muted"><Link href="/settings" className="underline underline-offset-4">Back to settings</Link></p>
    </div>
  );
}

export default function PaymentsSettingsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Card payments" description="Let customers pay your invoices online." />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
