import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { inboundAddress, listInbox } from "@/lib/services/inbox";
import { Card, EmptyState, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { CopyText } from "@/components/app/copy-text";
import { ExpensesTabs } from "../tabs";
import { purchaseFormData } from "../form-data";
import { findReceiptMatches } from "@/lib/services/receipt-match";
import { InboxCard } from "./inbox-item";
import { TestEmail } from "./test-email";

export const metadata: Metadata = { title: "Inbox" };
type SP = Promise<{ show?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const show = sp.show === "done" ? "done" : sp.show === "dismissed" ? "dismissed" : "new";
  const canWrite = can(company.role, "write");
  const [addr, items, lists] = await Promise.all([
    canWrite ? inboundAddress(db, company.id) : Promise.resolve(null),
    listInbox(db, company.id, show),
    purchaseFormData(db, company.id, today),
  ]);
  // the same amount and date the form starts with, so nothing is asked again on loading
  const found = new Map(canWrite && show === "new" ? await Promise.all(items.map(async (i) => [i.id, i.amount_guess_cents
    ? await findReceiptMatches(db, company.id, { amountCents: i.amount_guess_cents, date: i.date_guess && i.date_guess <= today ? i.date_guess : i.received_at.slice(0, 10), vendorId: i.vendor_guess_id }) : []] as const)) : []);
  const tab = (key: typeof show, label: string) => (
    <Link href={key === "new" ? "/expenses/inbox" : `/expenses/inbox?show=${key}`} aria-current={show === key ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", show === key ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {addr && (
        <Card title="Your bills address">
          {addr.address ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted">Forward bills and receipts here, or give it to vendors. They land below with their files, ready to add. Keep it private: anything sent to it shows up here.</p>
              <CopyText value={addr.address} label="Bills address" />
            </div>
          ) : (
            <p className="text-sm text-muted">Email in needs a mail service connected (INBOUND_EMAIL_SECRET, and INBOUND_EMAIL_MAILBOX or INBOUND_EMAIL_DOMAIN). Once it is, your private address will show here.</p>
          )}
        </Card>
      )}
      <nav aria-label="Which emails" className="flex gap-1">{tab("new", "To add")}{tab("done", "Added")}{tab("dismissed", "Dismissed")}</nav>
      {items.length === 0 ? (
        <EmptyState icon={<Inbox />} title={show === "new" ? "Nothing to add" : show === "done" ? "Nothing added from email yet" : "Nothing dismissed"} body="Emails sent to your bills address appear here." />
      ) : (
        <div className="flex flex-col gap-4">
          {items.map((i) => <InboxCard key={i.id} item={i} canWrite={canWrite} today={today} found={found.get(i.id) ?? []}
            lists={{ vendors: lists.vendors.map((v) => ({ value: v.value, label: v.label })), categories: lists.categories.map((c) => ({ value: c.value, label: c.label })), payFrom: lists.payFrom.map((a) => ({ id: a.id, name: a.name })) }} />)}
        </div>
      )}
      {process.env.NODE_ENV !== "production" && canWrite && <TestEmail />}
    </div>
  );
}

export default function InboxPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Inbox" description="Bills and receipts emailed in, waiting to be added" />
      <PageBody className="flex flex-col gap-5">
        <ExpensesTabs current="inbox" />
        <Suspense fallback={<TableSkeleton rows={4} />}><Body searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
