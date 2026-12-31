import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getOrder } from "@/lib/services/catering";
import { Banner, Card, StatusPill, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, cn, formatDate, formatMoney } from "@/components/ui";
import { PageBody, TableSkeleton } from "@/components/app/page-header";
import { OrderButtons } from "./order-buttons";
import { QuoteCard } from "./quote-card";
import { quoteState } from "@/lib/services/catering-quotes";
import { appUrl } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Catering order" };
const time = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const o = await getOrder(db, company.id, id);
  if (!o) notFound();
  const canWrite = can(company.role, "shop");
  const canInvoice = can(company.role, "write");
  const dep = o.deposit_invoice && !o.deposit_invoice.voided ? o.deposit_invoice : null;
  const fin = o.final_invoice && !o.final_invoice.voided ? o.final_invoice : null;
  const short = o.stock.filter((s) => s.qty > s.on_hand);
  const days = Math.round((Date.parse(o.event_date) - Date.parse(today)) / 86400000);
  const quote = canInvoice ? await quoteState(db, company.id, o.id) : null;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2 border-b border-border pb-4">
        <Link href="/catering" className="text-sm text-accent hover:underline">← Catering</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg wrap-anywhere">{o.title}</h1>
          {o.status === "cancelled" ? <StatusPill status="voided" label="Cancelled" /> : o.status === "done" ? <StatusPill status="closed" label="Invoiced" /> : <StatusPill status="open" label={days === 0 ? "Today" : days > 0 ? `In ${days} ${days === 1 ? "day" : "days"}` : "Event passed"} />}
        </div>
        <p className="text-sm">
          {formatDate(o.event_date)}{o.start_time ? ` at ${time(o.start_time)}` : ""} · {canInvoice ? <Link href={`/sales/customers/${o.customer_id}`} className="text-accent underline">{o.customer}</Link> : o.customer}
          {o.guests ? ` · ${o.guests} guests` : ""}{o.location ? ` · from ${o.location}` : ""}
        </p>
        {o.place && <p className="text-sm text-muted">{o.place}</p>}
        {o.status === "open" && (
          <p className="text-sm text-muted">
            {o.customer_reminded_on ? `Reminder emailed to the customer ${formatDate(o.customer_reminded_on)}.`
              : !o.remind_customer ? "No reminder email to the customer."
              : o.customer_email ? `${o.customer} gets a reminder email the day before.` : "No reminder email: the customer has no email address."}
          </p>
        )}
        {canWrite && <OrderButtons id={o.id} status={o.status} canDeposit={canInvoice && !!o.deposit_cents && !dep && o.status === "open"} canFinal={canInvoice && !fin && o.status !== "cancelled" && o.lines.length > 0} hasDeposit={!!dep} />}
      </header>

      {o.status === "open" && days < 0 && !fin && <Banner tone="info" title={canInvoice ? "The event has passed. Make the final invoice when you’re ready to bill it." : "The event has passed. Let the owner know it’s ready to bill."} />}
      {quote && o.status !== "cancelled" && (o.lines.length > 0 || quote.token) && (
        <Card title="Quote for the customer"><QuoteCard id={o.id} q={quote} origin={appUrl()} total={o.total_cents} hasEmail={!!o.customer_email} canQuote={o.status === "open" && days >= 0} /></Card>
      )}
      {o.notes && <Card title="Notes"><p className="text-sm whitespace-pre-wrap">{o.notes}</p></Card>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="What you’re charging">
          {!o.lines.length ? <p className="text-sm text-muted">Nothing yet. Edit the order to add it.</p> : (
            <Table>
              <caption className="sr-only">Lines on this order</caption>
              <THead><tr><Th>Item</Th><Th className="text-right">Qty</Th><Th className="text-right">Each</Th><Th className="text-right">Amount</Th></tr></THead>
              <TBody>{o.lines.map((l, i) => (
                <Tr key={i}><Td>{l.item}{l.description && <span className="block text-xs text-muted">{l.description}</span>}</Td><Td className="text-right tabular-nums">{l.qty}</Td><Td className="text-right tabular-nums">{formatMoney(l.rate_cents)}</Td><Td className="text-right tabular-nums">{formatMoney(l.amount_cents)}</Td></Tr>
              ))}</TBody>
              <TFoot><Tr><Td colSpan={3} className="font-semibold">Total before tax</Td><Td className="text-right font-semibold tabular-nums">{formatMoney(o.total_cents)}</Td></Tr></TFoot>
            </Table>
          )}
        </Card>

        <Card title="Money">
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt>Deposit{o.deposit_cents ? ` of ${formatMoney(o.deposit_cents)}` : ""}</dt>
              <dd>{!o.deposit_cents ? <span className="text-muted">None</span>
                : !dep ? <StatusPill status="draft" label="Not sent yet" />
                : <Link href={`/sales/invoices/${dep.id}`} className="inline-flex items-center gap-2 text-accent hover:underline">Invoice {dep.doc_number}{dep.balance_cents > 0 ? <StatusPill status="partial" label={dep.draft ? "Draft" : "Owed"} /> : <StatusPill status="paid" />}</Link>}</dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt>Final invoice</dt>
              <dd>{!fin ? <span className="text-muted">Not made yet</span>
                : <Link href={`/sales/invoices/${fin.id}`} className="inline-flex items-center gap-2 text-accent hover:underline">Invoice {fin.doc_number} for {formatMoney(fin.total_cents)}{fin.balance_cents > 0 ? <StatusPill status="sent" label="Owed" /> : <StatusPill status="paid" />}</Link>}</dd>
            </div>
          </dl>
          {dep && !fin && <p className="mt-3 text-xs text-muted">The final invoice takes the deposit off, so the customer only pays the rest.</p>}
        </Card>
      </div>

      {o.stock.length > 0 && (
        <Card title={`Stock it takes${o.location ? `, from ${o.location}` : ""}`}>
          {short.length > 0 && o.status === "open" && <p className="mb-3 text-sm font-semibold text-danger">Short on {short.map((s) => s.name).join(", ")}.</p>}
          <Table>
            <caption className="sr-only">Stock this order takes, against what’s on hand</caption>
            <THead><tr><Th>Item</Th><Th className="text-right">Needed</Th><Th className="text-right">On hand now</Th></tr></THead>
            <TBody>{o.stock.map((s) => (
              <Tr key={s.stock_item_id}><Td><Link href={`/stock/${s.stock_item_id}`} className="text-accent hover:underline">{s.name}</Link></Td><Td className="text-right tabular-nums">{s.qty} {s.unit}</Td>
                <Td className={cn("text-right tabular-nums", s.qty > s.on_hand && o.status === "open" && "font-semibold text-danger")}>{s.on_hand}</Td></Tr>
            ))}</TBody>
          </Table>
          <p className="mt-3 text-xs text-muted">Other orders around the same date may need the same stock. Catering shows the next two weeks together.</p>
        </Card>
      )}
      {canWrite && <Link href={`/catering/${o.id}/edit`} className={cn(buttonStyles({ variant: "secondary" }), "self-start")}>Edit the order</Link>}
    </div>
  );
}

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  return <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body params={params} /></Suspense></PageBody>;
}
