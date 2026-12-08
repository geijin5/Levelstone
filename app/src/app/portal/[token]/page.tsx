import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Download } from "lucide-react";
import { getBaseDb } from "@/lib/db/client";
import { portalByToken, type PortalInvoice } from "@/lib/services/portal";
import { loadLogo, logoDataUrl } from "@/lib/services/logo";
import { Amount, Banner, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { OpenInvoice } from "./open-button";

export const metadata: Metadata = { title: "Your account", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** the customer's portal: every invoice from this business, what's owed, and a statement */
async function Portal({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const p = await portalByToken(await getBaseDb(), token, { markOpened: true });
  if (!p) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center shadow-card">
        <h1 className="text-lg">This link doesn’t work anymore</h1>
        <p className="mt-2 text-sm text-muted">The business may have sent you a new one. Ask them for a fresh link.</p>
      </div>
    );
  }
  const logo = await loadLogo(p.logo_path);
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6" aria-labelledby="portal-title">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL of the business's own logo */}
          {logo && <img src={logoDataUrl(logo)} alt="" className="mb-3 block h-auto max-h-16 w-auto max-w-[200px]" />}
          <p className="text-sm text-muted">{p.company}</p>
          <h1 id="portal-title" className="text-2xl">{p.customer}</h1>
        </div>
        <a href={`/portal/${token}/statement`} className={buttonStyles({ variant: "secondary" })} download><Download aria-hidden className="size-4" />Statement (PDF)</a>
      </header>
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-border bg-bg p-5 shadow-card">
          <p className="text-sm text-muted">You owe</p>
          <p className="text-3xl font-semibold num"><Amount cents={p.owed_cents} /></p>
        </div>
        <div className="rounded-lg border border-border bg-bg p-5 shadow-card">
          <p className="text-sm text-muted">Overdue</p>
          <p className={`text-3xl font-semibold num ${p.overdue_cents ? "text-danger" : ""}`}><Amount cents={p.overdue_cents} /></p>
        </div>
      </section>
      {p.owed_cents === 0 && <Banner tone="success" title="You’re all paid up">Thank you. Past invoices are below.</Banner>}
      {p.open.length > 0 && (
        <section aria-labelledby="open-h" className="flex flex-col gap-2">
          <h2 id="open-h" className="text-base font-semibold">Open invoices</h2>
          <div className="overflow-x-auto rounded-lg border border-border bg-bg shadow-card">
            <Table>
              <caption className="sr-only">Open invoices</caption>
              <THead><tr><Th>Invoice</Th><Th>Status</Th><Th className="hidden sm:table-cell">Due</Th><Th numeric className="hidden sm:table-cell">Total</Th><Th numeric>Balance</Th><Th><span className="sr-only">Open</span></Th></tr></THead>
              <TBody>
                {p.open.map((i) => (
                  <Tr key={i.id}>
                    <Td>{i.doc_number ?? "Invoice"}<span className="block text-xs text-muted">{formatDate(i.txn_date)}</span><Receipts token={token} inv={i} /></Td>
                    <Td><InvoiceStatus inv={i} /></Td>
                    <Td className="hidden sm:table-cell">{i.due_date ? formatDate(i.due_date) : ""}</Td>
                    <Td numeric className="hidden sm:table-cell"><Amount cents={i.total_cents} /></Td>
                    <Td numeric className="font-semibold"><Amount cents={i.balance_cents} /></Td>
                    <Td className="text-right"><OpenInvoice token={token} id={i.id} label={`invoice ${i.doc_number ?? ""}`} pay /></Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        </section>
      )}
      {p.paid.length > 0 && (
        <section aria-labelledby="paid-h" className="flex flex-col gap-2">
          <h2 id="paid-h" className="text-base font-semibold">Paid</h2>
          <div className="overflow-x-auto rounded-lg border border-border bg-bg shadow-card">
            <Table>
              <caption className="sr-only">Paid invoices</caption>
              <THead><tr><Th>Invoice</Th><Th>Status</Th><Th numeric>Total</Th><Th>Receipt</Th><Th><span className="sr-only">Open</span></Th></tr></THead>
              <TBody>
                {p.paid.map((i) => (
                  <Tr key={i.id}>
                    <Td>{i.doc_number ?? "Invoice"}<span className="block text-xs text-muted">{formatDate(i.txn_date)}</span></Td>
                    <Td><InvoiceStatus inv={i} /></Td>
                    <Td numeric><Amount cents={i.total_cents} /></Td>
                    <Td>{i.payments.length ? <Receipts token={token} inv={i} block /> : <span className="text-sm text-muted">Paid by credit</span>}</Td>
                    <Td className="text-right"><OpenInvoice token={token} id={i.id} label={`invoice ${i.doc_number ?? ""}`} pay={false} /></Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        </section>
      )}
      <p className="text-center text-sm text-muted">Questions? Contact {p.company}{p.company_email ? <> at {p.company_email}</> : null}{p.company_phone ? <> or {p.company_phone}</> : null}. Keep this link private.</p>
    </article>
  );
}

/** paid, partly paid, not paid, and overdue on top */
function InvoiceStatus({ inv }: { inv: PortalInvoice }) {
  if (inv.status === "paid") return <StatusPill status="paid" label="Paid" detail={inv.payments.length ? `on ${formatDate(inv.payments[inv.payments.length - 1].txn_date)}` : undefined} />;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {inv.status === "partial" ? <StatusPill status="partial" label="Partly paid" /> : <StatusPill status="open" label="Not paid" />}
      {inv.overdue && <StatusPill status="overdue" label="Overdue" />}
    </span>
  );
}

/** a receipt for each payment put toward the invoice */
function Receipts({ token, inv, block = false }: { token: string; inv: PortalInvoice; block?: boolean }) {
  if (!inv.payments.length) return null;
  return (
    <ul className={block ? "flex flex-col gap-1" : "mt-1 flex flex-col gap-0.5"}>
      {inv.payments.map((x) => (
        <li key={x.id}>
          <a href={`/portal/${token}/receipt/${x.id}`} download className="inline-flex items-center gap-1 text-xs text-accent underline underline-offset-2">
            <Download aria-hidden className="size-3" />Receipt: <Amount cents={x.amount_cents} /> paid {formatDate(x.txn_date)}<span className="sr-only"> for invoice {inv.doc_number ?? ""}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default function PortalPage(props: { params: Promise<{ token: string }> }) {
  return (
    <div className="min-h-dvh bg-surface">
      <main id="main" className="px-4 py-8 sm:py-12">
        <Suspense fallback={<div aria-busy="true" className="mx-auto h-[70dvh] max-w-3xl animate-pulse rounded-lg bg-surface-sunken" />}>
          <Portal {...props} />
        </Suspense>
      </main>
    </div>
  );
}
