import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { customerTransactions, fmtAddress, getCustomer } from "@/lib/services/sales";
import { Amount, Banner, Card, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, Tabs, TabsContent, TabsList, TabsTrigger, buttonStyles, formatDate } from "@/components/ui";
import { Missing } from "@/components/app/missing";
import { exemptionText } from "@/lib/tax-exemption";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { TYPE_LABEL, docStatus, txnHref } from "@/components/app/txn-view";
import { ApplyCredits } from "@/components/app/apply-credits";
import { CustomerMore, NewForCustomer } from "../customer-menus";
import { CustomerReminders } from "@/components/app/reminder-controls";
import { PortalPanel } from "@/components/app/portal-panel";

export const metadata: Metadata = { title: "Customer" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

/** S17: one customer: what they owe, everything you've sold them, and their details */
async function Detail({ params, searchParams }: Props) {
  const [{ db, company, today }, { id }, sp] = await Promise.all([appContext(), params, searchParams]);
  const back = { href: "/sales/customers", label: "Customers" };
  if (!isUuid(id)) return <Missing what="customer" back={back} />;
  const c = await getCustomer(db, company.id, id, today);
  if (!c) return <Missing what="customer" back={back} />;
  const txns = await customerTransactions(db, company.id, id, today);
  const canWrite = can(company.role, "write");
  const billing = fmtAddress(c.billing_address);
  const shipping = fmtAddress(c.shipping_address);
  const sub = [c.company_name && c.company_name !== c.display_name ? c.company_name : null, c.emails[0], c.phone].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        title={c.display_name}
        description={sub || undefined}
        actions={<><Link href={`/sales/statements/new?customer=${c.id}`} className={buttonStyles({ variant: "secondary" })}>Statement</Link>{canWrite && <><CustomerMore id={c.id} name={c.display_name} active={c.is_active} />{c.is_active && <NewForCustomer id={c.id} />}</>}</>}
      />
      <PageBody className="flex max-w-6xl flex-col gap-6">
        {sp.saved === "1" && <Banner tone="success" title={`${c.display_name} saved`} />}
        {!c.is_active && <Banner tone="warning" title="This customer is inactive">They’re hidden from lists and can’t be picked on new forms. Their history stays here.</Banner>}

        <div className="grid gap-4 sm:grid-cols-3">
          <Card title="Open balance">
            <Amount cents={c.open_cents} className="text-xl font-bold" />
            {c.open_cents > 0 && canWrite && <Link href={`/sales/payments/new?customer=${c.id}`} className="mt-2 block text-sm text-accent underline-offset-2 hover:underline">Receive payment</Link>}
          </Card>
          <Card title="Overdue"><Amount cents={c.overdue_cents} tone={c.overdue_cents ? "danger" : "muted"} className="text-xl font-bold" /></Card>
          <Card title="Unused credit">
            <Amount cents={c.credit_cents} tone={c.credit_cents ? "default" : "muted"} className="text-xl font-bold" />
            {c.credit_cents > 0 && c.open_cents > 0 && canWrite && <div className="mt-2"><ApplyCredits customerId={c.id} variant="secondary" /></div>}
          </Card>
        </div>

        <PortalPanel customerId={c.id} defaultTo={c.emails.join(", ")} />
        <Tabs defaultValue="txns">
          <TabsList aria-label="Customer sections">
            <TabsTrigger value="txns" count={txns.length}>Transactions</TabsTrigger>
            <TabsTrigger value="details">Details</TabsTrigger>
          </TabsList>
          <TabsContent value="txns">
            {txns.length === 0 ? (
              <EmptyState
                title="Nothing with this customer yet"
                body="Invoices, payments, sales receipts and credit memos for them show up here."
                action={canWrite && c.is_active ? <Link href={`/sales/invoices/new?customer=${c.id}`} className={buttonStyles()}>Create an invoice</Link> : undefined}
              />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Transactions with {c.display_name}</caption>
                  <THead><tr><Th>Date</Th><Th>Type</Th><Th className="hidden md:table-cell">No.</Th><Th className="hidden md:table-cell">Due</Th><Th numeric className="hidden sm:table-cell">Total</Th><Th numeric>Balance</Th><Th className="hidden sm:table-cell">Status</Th></tr></THead>
                  <TBody>
                    {txns.map((t) => {
                      const st = docStatus({ txn_type: t.txn_type, status: t.status, is_overdue: t.overdue, viewed: t.viewed });
                      const shows = t.txn_type === "invoice" || t.txn_type === "credit_memo" || t.txn_type === "payment";
                      return (
                        <Tr key={t.id}>
                          <Td className="num whitespace-nowrap">{formatDate(t.txn_date)}</Td>
                          <Td>
                            <Link href={txnHref(t.txn_type, t.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[t.txn_type] ?? t.txn_type}<span className="md:hidden">{t.doc_number ? ` ${t.doc_number}` : ""}</span></Link>
                            <StatusPill status={st.status} label={st.label} detail={st.detail} className="mt-1 sm:hidden" />
                          </Td>
                          <Td className="num hidden md:table-cell">{t.doc_number}</Td>
                          <Td className="num hidden whitespace-nowrap md:table-cell">{t.due_date ? formatDate(t.due_date) : ""}</Td>
                          <Td numeric className="hidden sm:table-cell"><Amount cents={Number(t.total_cents)} /></Td>
                          <Td numeric>{shows ? <Amount cents={Number(t.balance_cents)} tone={Number(t.balance_cents) ? "default" : "muted"} /> : ""}</Td>
                          <Td className="hidden sm:table-cell"><StatusPill status={st.status} label={st.label} detail={st.detail} /></Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            )}
          </TabsContent>
          <TabsContent value="details">
            <dl className="grid max-w-3xl gap-x-8 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted">Name</dt><dd className="wrap-anywhere">{[c.given_name, c.family_name].filter(Boolean).join(" ") || "—"}</dd>
              <dt className="text-muted">Company</dt><dd className="wrap-anywhere">{c.company_name || "—"}</dd>
              <dt className="text-muted">Email</dt><dd className="wrap-anywhere">{c.emails.length ? c.emails.join(", ") : "—"}</dd>
              <dt className="text-muted">Phone</dt><dd>{c.phone || "—"}</dd>
              <dt className="text-muted">Billing address</dt><dd>{billing.length ? billing.map((l) => <span key={l} className="block">{l}</span>) : "—"}</dd>
              <dt className="text-muted">Shipping address</dt><dd>{shipping.length ? shipping.map((l) => <span key={l} className="block">{l}</span>) : billing.length ? "Same as billing" : "—"}</dd>
              <dt className="text-muted">Terms</dt><dd>{c.terms ?? "Your default"}</dd>
              <dt className="text-muted">Sales tax</dt><dd className="wrap-anywhere">{c.taxable ? "Taxable" : exemptionText(c.tax_exemption_reason, c.tax_exemption_details)}</dd>
              <dt className="text-muted">Notes</dt><dd className="whitespace-pre-wrap wrap-anywhere">{c.notes || "—"}</dd>
              <dt className="text-muted">Overdue reminders</dt>
              <dd>
                <CustomerReminders id={c.id} on={c.send_reminders} canWrite={canWrite} />
                <span className="mt-1 block text-xs text-muted">Sent only when automatic reminders are on in <Link href="/settings/automation" className="text-accent underline underline-offset-2">Settings, Automatic emails</Link>.</span>
              </dd>
            </dl>
            {canWrite && <Link href={`/sales/customers/${c.id}/edit`} className={`${buttonStyles({ variant: "secondary" })} mt-4`}>Edit details</Link>}
          </TabsContent>
        </Tabs>
      </PageBody>
    </>
  );
}

export default function CustomerPage(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><Detail {...props} /></Suspense>;
}
