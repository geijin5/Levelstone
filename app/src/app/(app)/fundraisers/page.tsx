import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { fundraiserTotals, listFundraisers } from "@/lib/services/fundraisers";
import { Card, EmptyState, StatusPill, Table, TBody, Td, Th, THead, Tr, formatDate, formatMoney } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { FundraiserForm } from "./fundraiser-form";

export const metadata: Metadata = { title: "Fundraisers" };
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };

async function Body() {
  const { db, company, today } = await appContext();
  if (company.role === "staff") return <NoAccess what="fundraisers" />;
  const [list, locations] = await Promise.all([listFundraisers(db, company.id), listLocations(db, company.id)]);
  const totals = await fundraiserTotals(db, company.id, list.map((f) => f.id));
  const shops = locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }));
  const owed = list.filter((f) => !f.paid_on && f.event_date < today).reduce((n, f) => n + (totals.get(f.id)?.give_cents ?? 0), 0);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
      <div className="flex flex-col gap-3">
        {owed > 0 && <p className="text-sm"><strong>{formatMoney(owed)}</strong> still to give from past fundraisers.</p>}
        {!list.length ? <EmptyState title="No fundraisers yet" body="Add a night like “20% to the Lincoln PTA, Thursday 5 to 8 pm”. Afterwards, Levelstone adds up that evening’s Square sales and works out what to give." /> : (
          <Table aria-label="Fundraisers">
            <THead><Tr><Th>Fundraiser</Th><Th>When</Th><Th className="text-right">Sales</Th><Th className="text-right">To give</Th><Th>Status</Th></Tr></THead>
            <TBody>
              {list.map((f) => {
                const t = totals.get(f.id);
                const past = f.event_date < today;
                return (
                  <Tr key={f.id}>
                    <Td><Link href={`/fundraisers/${f.id}`} className="text-accent underline">{f.name}</Link><span className="block text-xs text-muted">{f.percent}%{f.location ? ` · ${f.location}` : shops.length > 1 ? " · both shops" : ""}</span></Td>
                    <Td>{formatDate(f.event_date)}<span className="block text-xs text-muted">{clock(f.start_time)} to {clock(f.end_time)}</span></Td>
                    <Td className="text-right tabular-nums">{f.event_date > today ? "—" : formatMoney(t?.sales_cents ?? 0)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{f.event_date > today ? "—" : formatMoney(t?.give_cents ?? 0)}</Td>
                    <Td>{f.paid_on ? <StatusPill status="paid" label="Paid" /> : past ? <StatusPill status="overdue" label="To pay" /> : f.event_date === today ? <StatusPill status="open" label="Tonight" /> : <StatusPill status="draft" label="Coming up" />}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </div>
      {can(company.role, "write") && (
        <Card title="Add a fundraiser">
          <FundraiserForm id={null} shops={shops} initial={{ name: "", locationId: shops[0]?.id ?? "", eventDate: today, startTime: "17:00", endTime: "20:00", percent: "20", contact: "", notes: "" }} />
        </Card>
      )}
    </div>
  );
}

export default function FundraisersPage() {
  return (
    <>
      <PageHeader title="Fundraisers" description="Nights where a share of sales goes to a school, team or club: what was sold, what to give, and when you paid." />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body /></Suspense></PageBody>
    </>
  );
}
