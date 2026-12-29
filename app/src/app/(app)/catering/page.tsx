import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { CalendarDays, Plus } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listOrders, upcomingStockNeeds, type OrderRow } from "@/lib/services/catering";
import { formSettings, listRequests } from "@/lib/services/catering-requests";
import { Requests } from "./requests";
import { Card, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn, formatDate, formatMoney } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Catering" };
type SP = Promise<{ show?: string }>;
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const time = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

function Money({ row }: { row: OrderRow }) {
  if (row.status === "cancelled") return <StatusPill status="voided" label="Cancelled" />;
  if (row.final === "paid") return <StatusPill status="paid" />;
  if (row.final === "owed") return <StatusPill status="sent" label="Invoiced" />;
  if (row.deposit === "paid") return <StatusPill status="accepted" label="Deposit paid" />;
  if (row.deposit === "owed") return <StatusPill status="partial" label="Deposit owed" />;
  if (row.deposit === "to_send") return <StatusPill status="draft" label="Deposit to send" />;
  return <StatusPill status="open" label="Booked" />;
}

function Orders({ rows, today, caption }: { rows: OrderRow[]; today: string; caption: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <caption className="sr-only">{caption}</caption>
        <THead><tr><Th>When</Th><Th>Event</Th><Th>Customer</Th><Th className="text-right">Guests</Th><Th className="text-right">Total</Th><Th>Status</Th></tr></THead>
        <TBody>
          {rows.map((r) => (
            <Tr key={r.id}>
              <Td className="whitespace-nowrap">{formatDate(r.event_date)}{r.start_time ? <span className="block text-xs text-muted">{time(r.start_time)}</span> : null}{r.event_date === today && <span className="block text-xs font-semibold text-accent">Today</span>}</Td>
              <Td><Link href={`/catering/${r.id}`} className="font-medium text-accent hover:underline">{r.title}</Link>{r.location && <span className="block text-xs text-muted">{r.location}</span>}</Td>
              <Td>{r.customer}</Td>
              <Td className="text-right tabular-nums">{r.guests ?? "—"}</Td>
              <Td className="text-right tabular-nums">{formatMoney(r.total_cents)}</Td>
              <Td><Money row={r} /></Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const canWrite = can(company.role, "shop");
  const owner = can(company.role, "write");
  const [requests, form] = await Promise.all([listRequests(db, company.id), owner ? formSettings(db, company.id) : null]);
  const past = sp.show === "past";
  const rows = past
    ? (await listOrders(db, company.id, { to: shift(today, -1), status: "all" })).reverse()
    : await listOrders(db, company.id, { from: today, status: "open" });
  const needs = past ? [] : await upcomingStockNeeds(db, company.id, { from: today, to: shift(today, 14) });
  const short = needs.filter((n) => n.short > 0);
  return (
    <div className="flex flex-col gap-6">
      {!past && requests.length > 0 && <Requests rows={requests} canAct={canWrite} />}
      {owner && !form?.enabled && !past && (
        <p className="text-sm text-muted">Take requests on your website: <Link href="/catering/form" className="text-accent underline">set up the catering form</Link>.</p>
      )}
      <nav aria-label="Which orders" className="flex gap-1 text-sm">
        <Link href="/catering" aria-current={!past ? "page" : undefined} className={cn("rounded-md px-3 py-1.5", !past ? "bg-surface-sunken font-semibold" : "text-muted")}>Coming up</Link>
        <Link href="/catering?show=past" aria-current={past ? "page" : undefined} className={cn("rounded-md px-3 py-1.5", past ? "bg-surface-sunken font-semibold" : "text-muted")}>Past</Link>
      </nav>
      {!rows.length ? (
        <EmptyState icon={<CalendarDays aria-hidden />} title={past ? "No past orders" : "No catering orders coming up"}
          body={past ? "Orders move here the day after their event." : "Book an ice cream social, a party or a big tea order: the date, what you’re charging, a deposit, and the stock it takes."}
          action={canWrite && !past ? <Link href="/catering/new" className={buttonStyles()}><Plus aria-hidden className="size-4" />New order</Link> : undefined} />
      ) : <Orders rows={rows} today={today} caption={past ? "Past catering orders, newest first" : "Catering orders coming up, soonest first"} />}
      {needs.length > 0 && (
        <Card title="Stock for the next two weeks">
          <p className="mb-3 text-sm text-muted">{short.length ? `${short.length} ${short.length === 1 ? "item is" : "items are"} short for the orders coming up.` : "You have enough on hand for every order in the next two weeks."}</p>
          <Table>
            <caption className="sr-only">Stock the next two weeks’ orders take, against what each shop has</caption>
            <THead><tr><Th>Item</Th><Th>Shop</Th><Th className="text-right">Needed</Th><Th className="text-right">On hand</Th><Th className="text-right">Short</Th></tr></THead>
            <TBody>{needs.map((n) => (
              <Tr key={`${n.stock_item_id}-${n.location_id}`}>
                <Td>{n.name}</Td><Td>{n.location ?? "—"}</Td>
                <Td className="text-right tabular-nums">{n.needed} {n.unit}</Td>
                <Td className="text-right tabular-nums">{n.on_hand}</Td>
                <Td className={cn("text-right tabular-nums", n.short > 0 && "font-semibold text-danger")}>{n.short > 0 ? `${n.short} ${n.unit}` : "—"}</Td>
              </Tr>
            ))}</TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

/** the owner's way to the website form, once it's on */
async function FormLink() {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return null;
  const f = await formSettings(db, company.id);
  return f?.enabled ? <Link href="/catering/form" className={buttonStyles({ variant: "secondary" })}>Website form</Link> : null;
}

export default function CateringPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Catering" description="Parties, socials and big orders: the event, the deposit, the invoice and the stock it takes."
        actions={<div className="flex flex-wrap gap-2"><Suspense fallback={null}><FormLink /></Suspense><Link href="/catering/new" className={buttonStyles()}><Plus aria-hidden className="size-4" />New order</Link></div>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
