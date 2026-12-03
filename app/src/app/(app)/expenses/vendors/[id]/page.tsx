import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { fmtAddress } from "@/lib/services/sales";
import { getVendor, vendorTransactions } from "@/lib/services/purchases";
import { Amount, Banner, Card, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, Tabs, TabsContent, TabsList, TabsTrigger, buttonStyles, formatDate } from "@/components/ui";
import { Missing } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { TYPE_LABEL, txnHref } from "@/components/app/txn-view";
import { purchaseStatus } from "@/components/app/purchase-view";
import { ApplyVendorCredit } from "@/components/app/apply-vendor-credit";
import { NewForVendor, VendorMore } from "../vendor-menus";

export const metadata: Metadata = { title: "Vendor" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

/** S29: one vendor: what you owe them, everything you've paid them, and their details */
async function Detail({ params, searchParams }: Props) {
  const [{ db, company, today }, { id }, sp] = await Promise.all([appContext(), params, searchParams]);
  const back = { href: "/expenses/vendors", label: "Vendors" };
  if (!isUuid(id)) return <Missing what="vendor" back={back} />;
  const v = await getVendor(db, company.id, id, today);
  if (!v) return <Missing what="vendor" back={back} />;
  const txns = await vendorTransactions(db, company.id, id, today);
  const canWrite = can(company.role, "write");
  const address = fmtAddress(v.address);
  const sub = [v.company_name && v.company_name !== v.display_name ? v.company_name : null, v.emails[0], v.phone].filter(Boolean).join(" · ");

  return (
    <>
      <PageHeader
        title={v.display_name}
        description={sub || undefined}
        actions={canWrite ? <><VendorMore id={v.id} name={v.display_name} active={v.is_active} />{v.is_active && <NewForVendor id={v.id} />}</> : undefined}
      />
      <PageBody className="flex max-w-6xl flex-col gap-6">
        {sp.saved === "1" && <Banner tone="success" title={`${v.display_name} saved`} />}
        {!v.is_active && <Banner tone="warning" title="This vendor is inactive">They’re hidden from lists and can’t be picked on new forms. Their history stays here.</Banner>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card title="Open bills">
            <Amount cents={v.open_cents} className="text-xl font-bold" />
            {v.open_cents > 0 && canWrite && <Link href={`/expenses/pay-bills?vendor=${v.id}`} className="mt-2 block text-sm text-accent underline-offset-2 hover:underline">Pay bills</Link>}
          </Card>
          <Card title="Overdue"><Amount cents={v.overdue_cents} tone={v.overdue_cents ? "danger" : "muted"} className="text-xl font-bold" /></Card>
          <Card title="Unused credit">
            <Amount cents={v.credit_cents} tone={v.credit_cents ? "default" : "muted"} className="text-xl font-bold" />
            {v.credit_cents > 0 && v.open_cents > 0 && canWrite && <div className="mt-2"><ApplyVendorCredit vendorId={v.id} variant="secondary" /></div>}
          </Card>
          <Card title="Paid, last 30 days"><Amount cents={v.paid_30_cents} tone={v.paid_30_cents ? "default" : "muted"} className="text-xl font-bold" /></Card>
        </div>

        <Tabs defaultValue="txns">
          <TabsList aria-label="Vendor sections">
            <TabsTrigger value="txns" count={txns.length}>Transactions</TabsTrigger>
            <TabsTrigger value="details">Details</TabsTrigger>
          </TabsList>
          <TabsContent value="txns">
            {txns.length === 0 ? (
              <EmptyState
                title="Nothing with this vendor yet"
                body="Bills, expenses, payments and credits for them show up here."
                action={canWrite && v.is_active ? <Link href={`/expenses/bills/new?vendor=${v.id}`} className={buttonStyles()}>Enter a bill</Link> : undefined}
              />
            ) : (
              <div className="rounded-lg border border-border">
                <Table>
                  <caption className="sr-only">Transactions with {v.display_name}</caption>
                  <THead><tr><Th>Date</Th><Th>Type</Th><Th className="hidden md:table-cell">No.</Th><Th className="hidden md:table-cell">Due</Th><Th numeric className="hidden sm:table-cell">Total</Th><Th numeric>Balance</Th><Th className="hidden sm:table-cell">Status</Th></tr></THead>
                  <TBody>
                    {txns.map((t) => {
                      const st = purchaseStatus(t);
                      const owes = t.txn_type === "bill" || t.txn_type === "vendor_credit";
                      return (
                        <Tr key={t.id}>
                          <Td className="num whitespace-nowrap">{formatDate(t.txn_date)}</Td>
                          <Td>
                            <Link href={txnHref(t.txn_type, t.id)} className="text-accent underline-offset-2 hover:underline">{TYPE_LABEL[t.txn_type]}<span className="md:hidden">{t.doc_number ? ` ${t.doc_number}` : ""}</span></Link>
                            <StatusPill status={st.status} label={st.label} className="mt-1 sm:hidden" />
                          </Td>
                          <Td className="num hidden md:table-cell">{t.doc_number}</Td>
                          <Td className="num hidden whitespace-nowrap md:table-cell">{t.due_date ? formatDate(t.due_date) : ""}</Td>
                          <Td numeric className="hidden sm:table-cell"><Amount cents={t.total_cents} /></Td>
                          <Td numeric>{owes ? <Amount cents={t.balance_cents} tone={t.balance_cents ? "default" : "muted"} /> : <Amount cents={t.total_cents} tone="muted" />}</Td>
                          <Td className="hidden sm:table-cell"><StatusPill status={st.status} label={st.label} /></Td>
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
              <dt className="text-muted">Contact</dt><dd className="wrap-anywhere">{[v.given_name, v.family_name].filter(Boolean).join(" ") || "—"}</dd>
              <dt className="text-muted">Company</dt><dd className="wrap-anywhere">{v.company_name || "—"}</dd>
              <dt className="text-muted">Email</dt><dd className="wrap-anywhere">{v.emails.length ? v.emails.join(", ") : "—"}</dd>
              <dt className="text-muted">Phone</dt><dd>{v.phone || "—"}</dd>
              <dt className="text-muted">Mailing address</dt><dd>{address.length ? address.map((l) => <span key={l} className="block">{l}</span>) : "—"}</dd>
              <dt className="text-muted">Terms</dt><dd>{v.terms ?? "Your default"}</dd>
              <dt className="text-muted">Account no.</dt><dd className="wrap-anywhere">{v.account_no || "—"}</dd>
              <dt className="text-muted">1099</dt><dd>{v.track_1099 ? `Tracked${v.tax_id_masked ? ` · tax ID ${v.tax_id_masked}` : " · no tax ID yet"}` : "Not tracked"}</dd>
              <dt className="text-muted">Notes</dt><dd className="whitespace-pre-wrap wrap-anywhere">{v.notes || "—"}</dd>
            </dl>
            {canWrite && <Link href={`/expenses/vendors/${v.id}/edit`} className={`${buttonStyles({ variant: "secondary" })} mt-4`}>Edit details</Link>}
          </TabsContent>
        </Tabs>
      </PageBody>
    </>
  );
}

export default function VendorPage(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton /></PageBody>}><Detail {...props} /></Suspense>;
}
