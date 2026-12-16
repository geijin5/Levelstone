import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { taxLabel } from "@/lib/tax-label";
import { connection } from "next/server";
import { Download } from "lucide-react";
import { getBaseDb } from "@/lib/db/client";
import { currentUser } from "@/lib/auth/session";
import { fmtAddress, isLinkPreview, markViewed } from "@/lib/services/sales";
import { estimateByToken } from "@/lib/services/estimates";
import { loadLogo, logoDataUrl } from "@/lib/services/logo";
import { Amount, Banner, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate, formatMoney } from "@/components/ui";
import { Respond } from "./respond";

export const metadata: Metadata = { title: "Estimate", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** The customer's view of an emailed estimate: read it, download it, accept or decline it. No login. */
async function CustomerView({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const base = await getBaseDb();
  const d = await estimateByToken(base, token);
  if (!d) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center shadow-card">
        <h1 className="text-lg">This link doesn’t work anymore</h1>
        <p className="mt-2 text-sm text-muted">The estimate may have been sent again with a new link. Ask the business that sent it for a fresh one.</p>
      </div>
    );
  }
  const me = await currentUser();
  const isMember = me ? (await base.query(`select 1 from company_members where company_id = $1 and user_id = $2`, [d.company_id, me.id])).rows.length > 0 : false;
  if (!isMember && !d.voided && !isLinkPreview((await headers()).get("user-agent"))) await markViewed(base, d.id);
  const logo = await loadLogo(d.company_logo_path);
  const expired = !!d.expires_on && d.expires_on < d.today;
  const open = !d.voided && d.status !== "closed" && !expired;
  const answered = d.status === "accepted" || d.status === "rejected" ? d.status : null;
  const rows: [string, number][] = [
    ...(d.discount_cents || d.shipping_cents || d.tax_cents ? [["Subtotal", d.subtotal_cents] as [string, number]] : []),
    ...(d.discount_cents ? [[d.discount_percent ? `Discount (${Number(d.discount_percent)}%)` : "Discount", -d.discount_cents] as [string, number]] : []),
    ...(d.shipping_cents ? [["Shipping", d.shipping_cents] as [string, number]] : []),
    ...(d.tax_cents ? [[taxLabel(d), d.tax_cents] as [string, number]] : []),
    ["Total", d.total_cents],
  ];
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6" aria-labelledby="est-title">
      {isMember && <Banner tone="info" title="You're previewing this as the sender">Opening it while signed in to these books doesn’t mark it as viewed, but Accept and Decline here would answer for the customer.</Banner>}
      {d.voided && <Banner tone="warning" title="This estimate was withdrawn">If that’s a surprise, contact {d.company}.</Banner>}
      {d.status === "closed" && <Banner tone="success" title="This estimate is now an invoice">{d.company} will send you the invoice.</Banner>}
      {answered === "accepted" && d.status !== "closed" && <Banner tone="success" title="Accepted">{d.company} has your answer. They’ll be in touch about next steps.</Banner>}
      {answered === "rejected" && <Banner tone="info" title="Declined">{d.company} has your answer. Changed your mind? You can still accept it below.</Banner>}
      {expired && !d.voided && d.status !== "closed" && <Banner tone="warning" title="This estimate has expired">Ask {d.company} for an updated one.</Banner>}

      <section className="rounded-lg border border-border bg-bg p-6 shadow-card sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL of the business's own logo */}
            {logo && <img src={logoDataUrl(logo)} alt="" className="mb-3 block h-auto max-h-16 w-auto max-w-[200px]" />}
            <p className="wrap-anywhere text-base font-semibold">{d.company}</p>
            <address className="text-sm not-italic text-muted">
              {fmtAddress(d.company_address).map((l) => <span key={l} className="block">{l}</span>)}
              {d.company_email && <span className="block">{d.company_email}</span>}
              {d.company_phone && <span className="block">{d.company_phone}</span>}
            </address>
          </div>
          <div className="sm:text-right">
            <h1 id="est-title" className="text-xl">Estimate {d.doc_number}</h1>
            <div className="mt-1">
              {d.voided ? <StatusPill status="voided" /> : d.status === "closed" ? <StatusPill status="closed" label="Invoiced" /> : answered === "accepted" ? <StatusPill status="accepted" /> : answered === "rejected" ? <StatusPill status="rejected" label="Declined" /> : expired ? <StatusPill status="overdue" label="Expired" /> : null}
            </div>
          </div>
        </header>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-6 rounded-md bg-surface p-4">
          <div>
            <p className="text-xs text-muted">Estimate total</p>
            <p className="num text-display font-bold">{formatMoney(d.total_cents)}</p>
            {d.expires_on && <p className="text-sm text-muted">{expired ? "Expired" : "Good until"} {formatDate(d.expires_on)}</p>}
          </div>
          <a href={`/estimate/${token}/pdf`} className={buttonStyles({ variant: "secondary" })} download>
            <Download aria-hidden className="size-4" />Download PDF
          </a>
        </div>

        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Prepared for</dt>
            <dd className="wrap-anywhere">
              {d.customer}
              {fmtAddress(d.customer_address).map((l) => <span key={l} className="block text-muted">{l}</span>)}
            </dd>
          </div>
          <div className="sm:text-right">
            <dt className="text-xs text-muted">Estimate date</dt>
            <dd className="num">{formatDate(d.txn_date)}</dd>
          </div>
        </dl>

        <div className="mt-6 overflow-x-auto">
          <Table>
            <caption className="sr-only">What this estimate is for</caption>
            <THead><tr><Th>Item</Th><Th numeric className="hidden sm:table-cell">Qty</Th><Th numeric className="hidden sm:table-cell">Rate</Th><Th numeric>Amount</Th></tr></THead>
            <TBody>
              {d.lines.map((l, i) => (
                <Tr key={i}>
                  <Td className="max-w-md">
                    <span className="block font-semibold">{l.item}</span>
                    {l.description && <span className="block wrap-anywhere text-muted">{l.description}</span>}
                    {l.qty && l.rate_cents && <span className="num block text-xs text-muted sm:hidden">{Number(l.qty)} × {formatMoney(Number(l.rate_cents))}</span>}
                  </Td>
                  <Td numeric className="hidden sm:table-cell">{l.qty ? Number(l.qty).toString() : ""}</Td>
                  <Td numeric className="hidden sm:table-cell">{l.rate_cents ? <Amount cents={Number(l.rate_cents)} /> : ""}</Td>
                  <Td numeric><Amount cents={l.amount_cents} /></Td>
                </Tr>
              ))}
            </TBody>
            <TFoot>
              {rows.map(([label, cents]) => (
                <tr key={label}><Td className="sm:hidden">{label}</Td><Td colSpan={3} className="hidden sm:table-cell">{label}</Td><Td numeric><Amount cents={cents} /></Td></tr>
              ))}
            </TFoot>
          </Table>
        </div>

        {d.customer_memo && <p className="mt-6 whitespace-pre-wrap wrap-anywhere text-sm">{d.customer_memo}</p>}
      </section>

      {open && answered !== "accepted" && <Respond token={token} company={d.company} />}
    </article>
  );
}

export default function EstimateCustomerPage(props: { params: Promise<{ token: string }> }) {
  return (
    <div className="min-h-dvh bg-surface">
      <main id="main" className="px-4 py-8 sm:py-12">
        <Suspense fallback={<div aria-busy="true" className="mx-auto h-[70dvh] max-w-3xl animate-pulse rounded-lg bg-surface-sunken" />}>
          <CustomerView {...props} />
        </Suspense>
      </main>
    </div>
  );
}
