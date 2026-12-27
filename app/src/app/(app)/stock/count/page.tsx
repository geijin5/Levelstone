import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { pastCounts } from "@/lib/services/stock-count";
import { Table, TBody, Td, Th, THead, Tr, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { StartCount } from "./start-count";

export const metadata: Metadata = { title: "Stock count" };
const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

async function Body() {
  const { db, company } = await appContext();
  const [locations, past] = await Promise.all([listLocations(db, company.id), pastCounts(db, company.id)]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <p className="text-sm text-muted">Go round the shop and count each item. You won’t see what Stock expected until you’ve typed the count, so it’s a fair count. Missing stock (spills, samples, theft) shows at the end, with roughly what it cost.</p>
      {can(company.role, "write") && <StartCount shops={locations.map((l) => ({ id: l.id, name: l.name }))} />}
      {past.length > 0 && (
        <section aria-labelledby="h-past" className="flex flex-col gap-2">
          <h2 id="h-past" className="text-base font-semibold">Past counts</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <caption className="sr-only">Past stock counts, newest first</caption>
              <THead><tr><Th>Started</Th>{locations.length > 1 && <Th>Shop</Th>}<Th numeric>Counted</Th><Th numeric>Short</Th><Th numeric>Missing, about</Th><Th>Finished</Th></tr></THead>
              <TBody>
                {past.map((c) => (
                  <Tr key={c.id}>
                    <Td><Link href={`/stock/count/${c.id}`} className="text-accent underline">{formatDate(c.started_at.slice(0, 10))}</Link></Td>
                    {locations.length > 1 && <Td>{c.location ?? "—"}</Td>}
                    <Td numeric>{c.counted}</Td>
                    <Td numeric>{c.short}</Td>
                    <Td numeric>{c.short_cents ? money(c.short_cents) : "—"}</Td>
                    <Td>{c.finished_at ? c.finished_by ?? "Yes" : <span className="text-muted">Under way</span>}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        </section>
      )}
    </div>
  );
}

export default function CountPage() {
  return (
    <>
      <PageHeader title="Stock count" description={<>Count a shop, item by item, against what Stock expected. <Link href="/stock" className="underline">Back to Stock</Link></>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body /></Suspense></PageBody>
    </>
  );
}
