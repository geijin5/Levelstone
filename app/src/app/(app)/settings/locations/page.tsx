import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { accountLocations, listLocations, squareLocationMaps } from "@/lib/services/locations";
import { Card, EmptyState, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { AccountLocation, AddLocation, LocationRow, RereadSquare, SquareLocation } from "./controls";

export const metadata: Metadata = { title: "Locations" };

/** Your shops or branches, and how transactions get theirs */
async function Body() {
  const { db, company } = await appContext();
  const canWrite = can(company.role, "write");
  const [locs, accounts, squares] = await Promise.all([listLocations(db, company.id, { includeInactive: true }), accountLocations(db, company.id), squareLocationMaps(db, company.id)]);
  const active = locs.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }));
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="locs" className="flex flex-col gap-3">
        <h2 id="locs" className="text-base font-semibold">Your locations</h2>
        {locs.length === 0 ? (
          <EmptyState icon={<MapPin />} title="No locations yet" body="Add each shop or branch. Then every transaction can say which one it belongs to, and the profit and loss can show each one." />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <caption className="sr-only">Locations</caption>
              <THead><tr><Th>Name</Th><Th numeric>Transactions</Th><Th>Bank and card accounts</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
              <TBody>
                {locs.map((l) => (
                  <Tr key={l.id}>
                    <Td className="max-w-64 font-semibold"><span className="block truncate" title={l.name}>{l.name}</span>{!l.is_active && <span className="text-xs font-normal text-muted">Inactive</span>}</Td>
                    <Td numeric>{l.txns}</Td>
                    <Td className="max-w-72 truncate text-muted">{l.accounts.join(", ")}</Td>
                    <Td className="text-right">{canWrite && <LocationRow loc={l} />}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
        {canWrite && <AddLocation />}
      </section>

      {active.length > 0 && (
        <section aria-labelledby="accts" className="flex flex-col gap-3">
          <div>
            <h2 id="accts" className="text-base font-semibold">Bank and card accounts</h2>
            <p className="text-sm text-muted">When an account belongs to one location, everything new paid from it or deposited to it is that location’s. Leave an account that serves several locations as mixed, and set them on each transaction.</p>
          </div>
          {accounts.length === 0 ? <p className="text-sm text-muted">No bank or card accounts yet.</p> : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0 truncate font-semibold" title={a.name}>{a.name}<span className="ml-2 text-xs font-normal text-muted">{a.account_type === "credit_card" ? "Card" : "Bank"}</span></span>
                  {canWrite ? <AccountLocation account={a} locations={active} /> : <span className="text-sm text-muted">{active.find((l) => l.id === a.location_id)?.name ?? "No location"}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {active.length > 0 && squares.map((sq) => (
        <section key={sq.connectionId} aria-labelledby={`sq-${sq.connectionId}`} className="flex flex-col gap-3">
          <div>
            <h2 id={`sq-${sq.connectionId}`} className="text-base font-semibold">{sq.name}</h2>
            <p className="text-sm text-muted">Square keeps each sale, fee, refund and payout under one of its locations. Match them to yours, and Square lines come in already tagged; lines already in your books are tagged too, unless you set them by hand.</p>
          </div>
          {sq.seen.length === 0 ? (
            <p className="text-sm text-muted">Square’s locations show here after the next refresh.</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {sq.seen.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0"><span className="block truncate font-semibold" title={s.name}>{s.name}</span><span className="text-xs text-muted">{s.lines} line{s.lines === 1 ? "" : "s"} so far</span></span>
                  {canWrite ? <SquareLocation connectionId={sq.connectionId} square={s} current={sq.map[s.id] ?? null} locations={active} /> : <span className="text-sm text-muted">{active.find((l) => l.id === sq.map[s.id])?.name ?? "Not mapped"}</span>}
                </li>
              ))}
            </ul>
          )}
          {sq.unplaced > 0 && canWrite && (
            <Card>
              <p className="mb-3 text-sm">{sq.unplaced} Square line{sq.unplaced === 1 ? " was" : "s were"} brought in before Square locations were kept. Read the history again to find where each came from. Nothing is added twice, and nothing else about the lines changes.</p>
              <RereadSquare connectionId={sq.connectionId} lines={sq.unplaced} />
            </Card>
          )}
        </section>
      ))}

      <p className="text-sm text-muted">
        See the result in <Link href="/reports/profit-by-location" className="text-accent underline underline-offset-2">profit and loss by location</Link>. You can change any transaction’s location on its own page.
      </p>
    </div>
  );
}

export default function LocationsPage() {
  return (
    <>
      <PageHeader title="Locations" description="Your shops or branches, for a profit and loss for each" />
      <PageBody className="flex max-w-4xl flex-col gap-6">
        <Suspense fallback={<TableSkeleton />}><Body /></Suspense>
      </PageBody>
    </>
  );
}
