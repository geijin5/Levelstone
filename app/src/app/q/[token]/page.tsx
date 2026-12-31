import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { getBaseDb } from "@/lib/db/client";
import { publicQuote } from "@/lib/services/catering-quotes";
import { Banner, Table, TBody, Td, TFoot, Th, THead, Tr, formatDate, formatMoney } from "@/components/ui";
import { PrintButton } from "@/components/app/print-button";
import { Answer } from "./answer";

export const metadata: Metadata = { title: "Your quote", robots: { index: false, follow: false }, referrer: "no-referrer" };

const clock = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });

async function View({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const q = await publicQuote(await getBaseDb(), token);
  if (!q) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-border bg-bg p-8 text-center shadow-card">
        <h1 className="text-lg">This link doesn’t work anymore</h1>
        <p className="mt-2 text-sm text-muted">Ask the business that sent it for a fresh one.</p>
      </div>
    );
  }
  const canAnswer = !q.closed && (q.answer !== "accepted" || q.changed);
  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-5" aria-labelledby="q-title">
      {q.closed === "cancelled" && <Banner tone="warning" title="This order was cancelled">If that’s a surprise, contact {q.business}.</Banner>}
      {q.answer === "accepted" && !q.changed && <Banner tone="success" title={`Accepted by ${q.name}`}>{q.business} has your answer{q.answered_at ? ` (${formatDate(q.answered_at.slice(0, 10))})` : ""}. The date is booked.{q.deposit_cents ? ` They’ll send an invoice for the ${formatMoney(q.deposit_cents)} deposit.` : ""}</Banner>}
      {q.answer === "accepted" && q.changed && <Banner tone="warning" title="This quote changed after you accepted it">Have a look at the new total below.</Banner>}
      {q.answer === "declined" && <Banner tone="info" title="Declined">{q.business} has your answer. Changed your mind? You can still accept it below.</Banner>}

      <section className="flex flex-col gap-5 rounded-lg border border-border bg-bg p-6 shadow-card sm:p-8 print:border-0 print:shadow-none">
        <header className="flex flex-col gap-1">
          <p className="text-base font-semibold">{q.business}</p>
          {(q.business_email || q.business_phone) && <p className="text-sm text-muted">{[q.business_email, q.business_phone].filter(Boolean).join(" · ")}</p>}
          <h1 id="q-title" className="mt-3 text-2xl">Quote: {q.title}</h1>
          <p className="text-sm text-muted">For {q.customer}</p>
        </header>
        <dl className="grid gap-3 rounded-md bg-surface p-4 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted">When</dt><dd>{longDate(q.event_date)}{q.start_time ? ` at ${clock(q.start_time)}` : ""}</dd></div>
          {q.place && <div><dt className="text-xs text-muted">Where</dt><dd className="wrap-anywhere">{q.place}</dd></div>}
          {q.guests && <div><dt className="text-xs text-muted">Guests</dt><dd>{q.guests}</dd></div>}
          {q.shop && <div><dt className="text-xs text-muted">From</dt><dd>{q.shop}</dd></div>}
        </dl>
        <Table>
          <caption className="sr-only">What the quote includes</caption>
          <THead><tr><Th>Item</Th><Th className="text-right">Qty</Th><Th className="text-right">Each</Th><Th className="text-right">Amount</Th></tr></THead>
          <TBody>{q.lines.map((l, i) => (
            <Tr key={i}><Td>{l.item}{l.description && <span className="block text-xs text-muted">{l.description}</span>}</Td><Td className="text-right tabular-nums">{l.qty}</Td><Td className="text-right tabular-nums">{formatMoney(l.rate_cents)}</Td><Td className="text-right tabular-nums">{formatMoney(l.amount_cents)}</Td></Tr>
          ))}</TBody>
          <TFoot>
            <Tr><Td colSpan={3} className="font-semibold">Total{q.total_cents ? " before tax" : ""}</Td><Td className="text-right font-semibold tabular-nums">{formatMoney(q.total_cents)}</Td></Tr>
            {q.deposit_cents > 0 && <Tr><Td colSpan={3}>Deposit to book the date</Td><Td className="text-right tabular-nums">{formatMoney(q.deposit_cents)}</Td></Tr>}
          </TFoot>
        </Table>
        <p className="text-xs text-muted">Sales tax, if any, is added on the invoice.{q.deposit_cents ? " The deposit comes off the final invoice." : ""}</p>
        {canAnswer && <Answer token={token} business={q.business} again={q.answer === "accepted" && q.changed} />}
        {q.closed === "passed" && <p className="text-sm text-muted">The event date has passed.</p>}
        <span className="self-start print:hidden"><PrintButton /></span>
      </section>
    </article>
  );
}

export default function QuotePage(props: { params: Promise<{ token: string }> }) {
  return (
    <div className="min-h-dvh bg-surface print:bg-bg">
      <main id="main" className="px-4 py-8 sm:py-12 print:p-0">
        <Suspense fallback={<div aria-busy="true" className="mx-auto h-[60dvh] max-w-2xl animate-pulse rounded-lg bg-surface-sunken" />}>
          <View {...props} />
        </Suspense>
      </main>
    </div>
  );
}
