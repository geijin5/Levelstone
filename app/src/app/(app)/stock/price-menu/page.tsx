import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { priceMenu } from "@/lib/services/price-menu";
import { Banner, Card, formatDate, formatMoney } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MenuSheet } from "./menu-sheet";
import { MenuActions, MenuEditor } from "./menu-editor";

export const metadata: Metadata = { title: "Price menu" };
const price = (c: number | null) => (c == null ? "not on it" : formatMoney(c));

async function Body() {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return <NoAccess what="change the price menu" />;
  const m = await priceMenu(db, company.id);
  if (!m.connected) return <Banner tone="info" title="Connect Square first">The price menu uses your Square items and prices. <Link href="/stock/square" className="text-accent underline">Connect Square</Link>.</Banner>;
  return (
    <div className="flex flex-col gap-6">
      <MenuActions connected={m.connected} />
      {!m.items.length && <Banner tone="info" title="No prices from Square yet">Tap <strong>Read prices from Square</strong>. Items need a price in Square to show here.</Banner>}
      {m.changes.length > 0 && (
        <div className="print:hidden">
          <Banner tone="warning" title={`${m.changes.length} ${m.changes.length === 1 ? "price has" : "prices have"} changed since you printed on ${formatDate(m.printed_at!.slice(0, 10))}`}>
            <ul className="mt-1 list-disc pl-5" aria-label="Changed prices">
              {m.changes.map((c) => <li key={`${c.name}|${c.option}`}>{c.name}{c.option ? ` (${c.option})` : ""}: {price(c.was)} → {price(c.now)}</li>)}
            </ul>
            <p className="mt-1">Print it again, then tap <strong>I printed it</strong>.</p>
          </Banner>
        </div>
      )}
      {m.items.length > 0 && <MenuSheet m={m} business={company.name.replace(/\.$/, "")} />}
      {m.items.length > 0 && <Card title="Choose what’s on it" className="print:hidden"><MenuEditor items={m.items} settings={m} /></Card>}
    </div>
  );
}

export default function PriceMenuPage() {
  return (
    <>
      <div className="print:hidden"><PageHeader title="Price menu" description="A menu to print with your prices from Square. Change a price in Square and this page tells you it’s time to reprint." /></div>
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body /></Suspense></PageBody>
    </>
  );
}
