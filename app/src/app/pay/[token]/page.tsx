import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Download } from "lucide-react";
import { getBaseDb } from "@/lib/db/client";
import { currentUser } from "@/lib/auth/session";
import { docByToken, fmtAddress, markViewed } from "@/lib/services/sales";
import { Amount, Banner, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate, formatMoney } from "@/components/ui";

export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * S22: what the customer sees from the email link. No login: the link's token is the key, and
 * only its hash is stored. The first open by someone outside the books marks the invoice Viewed.
 * Paying online arrives in M7; until then the page says how to pay.
 */
async function CustomerView({ params }: { params: Promise<{ token: string }> }) {
  await connection(); // per request, never prerendered: it reads the clock, cookies and the database
  const { token } = await params;
  const base = await getBaseDb();
  const d = await docByToken(base, token);
  if (!d) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center shadow-card">
        <h1 className="text-lg">This link doesn’t work anymore</h1>
        <p className="mt-2 text-sm text-muted">The invoice may have been sent again with a new link, or the link was copied incompletely. Ask the business that sent it for a fresh one.</p>
      </div>
    );
  }
  // a member of these books previewing the link isn't the customer opening it
  const me = await currentUser();
  const isMember = me ? (await base.query(`select 1 from company_members where company_id = $1 and user_id = $2`, [d.company_id, me.id])).rows.length > 0 : false;
  if (!isMember && !d.voided) await markViewed(base, d.id);

  const paid = d.balance_cents === 0 && d.total_cents > 0;
  const overdue = !d.voided && !paid && d.due_date != null && d.due_date < d.today; // "today" where the business is, from the database
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6" aria-labelledby="inv-title">
      {isMember && <Banner tone="info" title="You're previewing this as the sender">Opening it while signed in to these books doesn’t mark it as viewed.</Banner>}
      {d.voided && <Banner tone="warning" title="This invoice was cancelled">Nothing is owed on it. If that’s a surprise, contact {d.company}.</Banner>}

      <section className="rounded-lg border border-border bg-bg p-6 shadow-card sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="wrap-anywhere text-base font-semibold">{d.company}</p>
            <address className="text-sm not-italic text-muted">
              {fmtAddress(d.company_address).map((l) => <span key={l} className="block">{l}</span>)}
              {d.company_email && <span className="block">{d.company_email}</span>}
              {d.company_phone && <span className="block">{d.company_phone}</span>}
            </address>
          </div>
          <div className="sm:text-right">
            <h1 id="inv-title" className="text-xl">Invoice {d.doc_number}</h1>
            <div className="mt-1">
              {d.voided ? <StatusPill status="voided" /> : paid ? <StatusPill status="paid" /> : overdue ? <StatusPill status="overdue" /> : d.paid_cents > 0 ? <StatusPill status="partial" /> : null}
            </div>
          </div>
        </header>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-6 rounded-md bg-surface p-4">
          <div>
            <p className="text-xs text-muted">{paid ? "Paid in full" : "Amount due"}</p>
            <p className="num text-display font-bold">{formatMoney(d.voided ? 0 : d.balance_cents)}</p>
            {!paid && !d.voided && d.due_date && <p className="text-sm text-muted">Due {formatDate(d.due_date)}{d.terms ? ` · ${d.terms}` : ""}</p>}
          </div>
          <a href={`/pay/${token}/pdf`} className={buttonStyles({ variant: "secondary" })} download>
            <Download aria-hidden className="size-4" />Download PDF
          </a>
        </div>

        <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Billed to</dt>
            <dd className="wrap-anywhere">
              {d.customer}
              {fmtAddress(d.customer_address).map((l) => <span key={l} className="block text-muted">{l}</span>)}
            </dd>
          </div>
          <div className="sm:text-right">
            <dt className="text-xs text-muted">Invoice date</dt>
            <dd className="num">{formatDate(d.txn_date)}</dd>
          </div>
        </dl>

        <div className="mt-6 overflow-x-auto">
          <Table>
            <caption className="sr-only">What this invoice is for</caption>
            <THead><tr><Th>Item</Th><Th numeric className="hidden sm:table-cell">Qty</Th><Th numeric className="hidden sm:table-cell">Rate</Th><Th numeric>Amount</Th></tr></THead>
            <TBody>
              {d.lines.map((l, i) => (
                <Tr key={i}>
                  <Td className="max-w-md">
                    <span className="block font-semibold">{l.item}</span>
                    {l.description && <span className="block wrap-anywhere text-muted">{l.description}</span>}
                    {/* on a phone, qty × rate sits under the item instead of in its own columns */}
                    {l.qty && l.rate_cents && <span className="num block text-xs text-muted sm:hidden">{Number(l.qty)} × {formatMoney(Number(l.rate_cents))}</span>}
                  </Td>
                  <Td numeric className="hidden sm:table-cell">{l.qty ? Number(l.qty).toString() : ""}</Td>
                  <Td numeric className="hidden sm:table-cell">{l.rate_cents ? <Amount cents={Number(l.rate_cents)} /> : ""}</Td>
                  <Td numeric><Amount cents={l.amount_cents} /></Td>
                </Tr>
              ))}
            </TBody>
            <TFoot>
              <tr><Td className="sm:hidden">Total</Td><Td colSpan={3} className="hidden sm:table-cell">Total</Td><Td numeric><Amount cents={d.total_cents} /></Td></tr>
              {d.paid_cents > 0 && <tr><Td className="sm:hidden">Paid or credited</Td><Td colSpan={3} className="hidden sm:table-cell">Paid or credited</Td><Td numeric><Amount cents={-d.paid_cents} /></Td></tr>}
              {d.paid_cents > 0 && <tr><Td className="sm:hidden">Balance</Td><Td colSpan={3} className="hidden sm:table-cell">Balance</Td><Td numeric><Amount cents={d.balance_cents} /></Td></tr>}
            </TFoot>
          </Table>
        </div>

        {d.customer_memo && <p className="mt-6 whitespace-pre-wrap wrap-anywhere text-sm">{d.customer_memo}</p>}
      </section>

      {!paid && !d.voided && (
        <p className="text-center text-sm text-muted">
          To pay, use the payment details {d.company} gave you{d.company_email ? <>, or write to {d.company_email}</> : null}. Online payment isn’t switched on for this invoice.
        </p>
      )}
    </article>
  );
}

export default function PayPage(props: { params: Promise<{ token: string }> }) {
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
