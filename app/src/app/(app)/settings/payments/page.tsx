import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { appContext } from "@/lib/context";
import { APP_NAME } from "@/lib/brand";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { getPaymentAccount, paymentState, refreshPaymentAccount, stripeConfigured } from "@/lib/payments/connect";
import { Amount, Banner, Card, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { moneyAccounts } from "@/lib/payments/money-flow";
import { disputesToWriteOff } from "@/lib/payments/dispute-write-off";
import { formatMoney } from "@/components/ui/format";
import { AcceptOnlineToggle, MoneyAccountsForm, SetupButton, WriteOffDispute } from "./payments-controls";

export const metadata: Metadata = { title: "Card payments" };
type SP = Promise<{ stripe?: string }>;

/** Settings → Card payments: connect this business's own Stripe account so customers can pay invoices by card */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { company, db } = await appContext();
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
          <li>Each payment is recorded against its invoice for you, into <span className="font-semibold">Card processor clearing</span>, with Stripe’s fee as an expense.</li>
          <li>Refunds you give in Stripe are recorded too, and the invoice opens again by the amount refunded. When Stripe pays out, the payout is recorded as a transfer to your bank, ready to match in Banking.</li>
          <li>Disputes are handled in your Stripe dashboard; record their outcome in your books yourself.</li>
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

      {state !== "none" && <MoneyCard companyId={company.id} isAdmin={isAdmin} canWrite={can(company.role, "write")} db={db} />}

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

/** where fees and payouts are recorded, and the latest payouts */
async function MoneyCard({ companyId, isAdmin, canWrite, db }: { companyId: string; isAdmin: boolean; canWrite: boolean; db: Awaited<ReturnType<typeof appContext>>["db"] }) {
  const base = await getBaseDb();
  const chosen = await moneyAccounts(base, companyId, false).catch(() => null);
  const [accts, payouts, disputes, toWriteOff] = await Promise.all([
    db.query<{ id: string; name: string; account_type: string }>(
      `select id, name, account_type from accounts where company_id = $1 and is_active and account_type in ('bank','expense') order by account_type, number nulls last, name`, [companyId],
    ),
    db.query<{ stripe_payout_id: string; arrival_date: string; amount_cents: string; ours_cents: string; other_count: number; status: string; failure_message: string | null }>(
      `select stripe_payout_id, arrival_date::text, amount_cents::text, ours_cents::text, other_count, status, failure_message from stripe_payouts where company_id = $1 order by arrival_date desc limit 5`, [companyId],
    ),
    db.query<{ stripe_dispute_id: string; status: string; amount_cents: string; respond_by: string | null; invoice_id: string | null; doc_number: string | null; customer: string | null }>(
      `select d.stripe_dispute_id, d.status, d.amount_cents::text, d.respond_by::text, d.invoice_id, t.doc_number, c.display_name as customer
         from stripe_disputes d left join transactions t on t.id = d.invoice_id left join contacts c on c.id = t.contact_id
        where d.company_id = $1 order by (d.status in ('won','lost','warning_closed','charge_refunded')), d.created_at desc limit 10`, [companyId],
    ),
    disputesToWriteOff(db, companyId),
  ]);
  const banks = accts.rows.filter((a) => a.account_type === "bank");
  const expenses = accts.rows.filter((a) => a.account_type === "expense");
  const name = (id: string | undefined) => accts.rows.find((a) => a.id === id)?.name ?? "Card processing fees (made when the first fee arrives)";
  return (
    <Card title="Where Stripe’s money goes in your books">
      {isAdmin && banks.length > 0 && expenses.length > 0 ? (
        <MoneyAccountsForm banks={banks} expenses={expenses} payout={chosen?.payoutAccountId ?? banks[0].id} fee={chosen?.feeAccountId || expenses[0].id} />
      ) : (
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">Payouts go to</dt><dd>{name(chosen?.payoutAccountId)}</dd>
          <dt className="text-muted">Fees go to</dt><dd>{name(chosen?.feeAccountId)}</dd>
        </dl>
      )}
      <h3 className="mt-6 mb-2 text-sm font-semibold">Latest payouts</h3>
      {payouts.rows.length === 0 ? (
        <p className="text-sm text-muted">None yet. Stripe usually pays out a couple of business days after a payment.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <THead><tr><Th>Arrives</Th><Th numeric>Payout</Th><Th numeric>From invoices here</Th></tr></THead>
            <TBody>
              {payouts.rows.map((p) => (
                <Tr key={p.stripe_payout_id}>
                  <Td className="num">{formatDate(p.arrival_date)}{p.status === "failed" && <span className="block text-xs text-danger">Sent back by the bank{p.failure_message ? `: ${p.failure_message}` : ""}</span>}</Td>
                  <Td numeric><Amount cents={Number(p.amount_cents)} /></Td>
                  <Td numeric><Amount cents={Number(p.ours_cents)} />{p.other_count > 0 && <span className="block text-xs text-muted">plus {p.other_count} other Stripe {p.other_count === 1 ? "item" : "items"} to file yourself</span>}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      <h3 className="mt-6 mb-2 text-sm font-semibold">Card disputes</h3>
      {disputes.rows.length === 0 ? (
        <p className="text-sm text-muted">None. If a customer disputes a payment with their bank, it shows here and in your books, and you respond in your Stripe dashboard.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <THead><tr><Th>Invoice</Th><Th>Where it stands</Th><Th numeric>Amount</Th></tr></THead>
            <TBody>
              {disputes.rows.map((d) => (
                <Tr key={d.stripe_dispute_id}>
                  <Td>
                    {d.invoice_id ? <Link href={`/sales/invoices/${d.invoice_id}`} className="font-medium text-accent hover:underline">Invoice {d.doc_number ?? ""}</Link> : "Invoice"}
                    {d.customer && <span className="block max-w-64 truncate text-xs text-muted">{d.customer}</span>}
                  </Td>
                  <Td>
                    {DISPUTE[d.status] ?? "Open"}
                    {d.respond_by && OPEN.has(d.status) && <span className="block text-xs text-muted">Respond by {formatDate(d.respond_by)}</span>}
                    {(() => {
                      const w = canWrite ? toWriteOff.find((x) => x.disputeId === d.stripe_dispute_id) : undefined;
                      return w ? <span className="mt-1 block"><WriteOffDispute disputeId={w.disputeId} invoiceLabel={`Invoice ${w.docNumber ?? ""}`.trim()} amount={formatMoney(w.amountCents)} /></span> : null;
                    })()}
                  </Td>
                  <Td numeric><Amount cents={Number(d.amount_cents)} /></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

const DISPUTE: Record<string, string> = {
  warning_needs_response: "Inquiry: respond in Stripe", needs_response: "Needs your response in Stripe",
  warning_under_review: "Inquiry with the bank", under_review: "With the bank",
  won: "Won: the money came back", lost: "Lost", warning_closed: "Inquiry closed", charge_refunded: "Closed: you refunded it",
};
const OPEN = new Set(["warning_needs_response", "needs_response"]);
