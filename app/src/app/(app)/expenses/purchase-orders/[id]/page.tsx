import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { FileDown } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getPurchaseOrder } from "@/lib/services/purchase-orders";
import { Amount, Banner, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { Missing } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { EmailPo, ReceivePo } from "./po-actions";

export const metadata: Metadata = { title: "Purchase order" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

async function Body({ params, searchParams }: Props) {
  const [{ db, company, today }, { id }, sp] = await Promise.all([appContext(), params, searchParams]);
  const back = { href: "/expenses/purchase-orders", label: "Purchase orders" };
  const po = isUuid(id) ? await getPurchaseOrder(db, company.id, id) : null;
  if (!po) return <Missing what="purchase order" back={back} />;
  const canWrite = can(company.role, "write");
  const qty = (q: string) => Number(q).toLocaleString("en-US", { maximumFractionDigits: 4 });
  return (
    <>
      <PageHeader title={`Purchase order ${po.doc_number ?? ""}`} description={`${po.vendor.name}, ${formatDate(po.txn_date)}`}
        actions={<a href={`/expenses/purchase-orders/${po.id}/pdf`} target="_blank" rel="noopener" className={buttonStyles({ variant: "secondary" })}><FileDown aria-hidden className="size-4" />PDF</a>} />
      <PageBody className="flex max-w-4xl flex-col gap-6">
        {sp.saved && <Banner tone="success" title="Purchase order saved">Email it to the vendor below, or download the PDF.</Banner>}
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <StatusPill status={po.status === "open" ? "open" : po.status === "voided" ? "voided" : "paid"} label={po.status === "open" ? "Open" : po.bill_id ? "Received" : po.status === "voided" ? "Void" : "Closed"} />
          {po.expected_date && <span className="text-muted">Needed by {formatDate(po.expected_date)}</span>}
          {po.sent_at && <span className="text-muted">Emailed {formatDate(po.sent_at.slice(0, 10))}</span>}
          {po.bill_id && <Link href={`/expenses/bills/${po.bill_id}`} className="text-accent underline underline-offset-2">See the bill</Link>}
        </div>
        <div className="overflow-x-auto rounded-lg border border-border bg-bg">
          <Table>
            <caption className="sr-only">Products ordered</caption>
            <THead><tr><Th>Product</Th><Th numeric>Quantity</Th><Th numeric>Cost each</Th><Th numeric>Amount</Th></tr></THead>
            <TBody>{po.lines.map((l, n) => <Tr key={n}><Td>{l.item}{l.description && <span className="block text-xs text-muted">{l.description}</span>}</Td><Td numeric>{qty(l.qty)}</Td><Td numeric><Amount cents={Number(l.rate_cents)} /></Td><Td numeric><Amount cents={l.amount_cents} /></Td></Tr>)}</TBody>
            <TFoot><tr><Td className="font-semibold">Total</Td><Td /><Td /><Td numeric className="font-semibold"><Amount cents={po.total_cents} /></Td></tr></TFoot>
          </Table>
        </div>
        {po.message && <p className="text-sm text-muted">{po.message}</p>}
        {canWrite && po.status === "open" && (
          <div className="grid gap-4 md:grid-cols-2">
            <ReceivePo id={po.id} today={today} />
            <EmailPo id={po.id} defaultTo={po.vendor.emails.join(", ")} />
          </div>
        )}
      </PageBody>
    </>
  );
}

export default function PoPage(props: Props) {
  return <Suspense fallback={<PageBody><TableSkeleton rows={4} /></PageBody>}><Body {...props} /></Suspense>;
}
