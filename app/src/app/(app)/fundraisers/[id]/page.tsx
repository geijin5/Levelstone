import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { listLocations } from "@/lib/services/locations";
import { flyerState, fundraiserTotals, getFundraiser } from "@/lib/services/fundraisers";
import { appUrl } from "@/lib/auth/session";
import { Card, StatusPill, formatDate, formatMoney } from "@/components/ui";
import { NoAccess } from "@/components/app/missing";
import { PrintButton } from "@/components/app/print-button";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { EditFundraiser, FlyerControl, PaidControl } from "./fundraiser-controls";

export const metadata: Metadata = { title: "Fundraiser" };
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  if (company.role === "staff") return <NoAccess what="fundraisers" />;
  if (!isUuid(id)) notFound();
  const f = await getFundraiser(db, company.id, id);
  if (!f) notFound();
  const [t, locations, flyer] = await Promise.all([fundraiserTotals(db, company.id, [f.id]).then((m) => m.get(f.id)!), listLocations(db, company.id), flyerState(db, company.id, f.id)]);
  const shops = locations.filter((l) => l.is_active).map((l) => ({ id: l.id, name: l.name }));
  const upcoming = f.event_date > today;
  const tz = company.timezone || "UTC";
  const readAt = t.read_through ? new Date(t.read_through).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  const write = can(company.role, "write");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{f.name}</h2>
        <p>{formatDate(f.event_date)}, {clock(f.start_time)} to {clock(f.end_time)} · {f.percent}% of sales{f.location ? ` at ${f.location}` : shops.length > 1 ? " at both shops" : ""}</p>
        {f.contact && <p className="text-sm text-muted">{f.contact}</p>}
        {f.notes && <p className="text-sm whitespace-pre-wrap">{f.notes}</p>}
      </header>

      {write && <Card title="Flyer"><FlyerControl id={f.id} token={flyer.token} note={flyer.note} origin={appUrl()} /></Card>}

      {upcoming ? <Card><p className="text-sm">It hasn’t happened yet. Afterwards, the evening’s Square sales and what to give show here.</p></Card> : (
        <Card title="The evening">
          <dl className="grid grid-cols-3 gap-3">
            <div><dt className="text-xs text-muted">Sales</dt><dd className="text-2xl font-semibold tabular-nums">{formatMoney(t.sales_cents)}</dd></div>
            <div><dt className="text-xs text-muted">Orders</dt><dd className="text-2xl font-semibold tabular-nums">{t.orders}</dd></div>
            <div><dt className="text-xs text-muted">To give ({f.percent}%)</dt><dd className="text-2xl font-semibold tabular-nums text-accent">{formatMoney(t.give_cents)}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-muted">Square sales Levelstone has read{readAt ? ` (up to ${readAt})` : ""}, {clock(f.start_time)} to {clock(f.end_time)}, before tax and tips, with refunds taken off.{f.event_date === today ? " Tonight’s sales keep coming in every 15 minutes." : ""}</p>
          {!readAt && <p className="mt-2 text-sm text-warning">Levelstone hasn’t read any Square sales yet. Connect Square in Banking, or check Stock → Square.</p>}
        </Card>
      )}

      {!upcoming && (
        <Card title="Payment" action={f.paid_on ? <StatusPill status="paid" label={`Paid ${formatDate(f.paid_on)}`} /> : <StatusPill status="overdue" label="To pay" />}>
          {f.paid_on && f.paid_note && <p className="mb-2 text-sm">{f.paid_note}</p>}
          {write ? <PaidControl id={f.id} paidOn={f.paid_on} today={today} /> : !f.paid_on && <p className="text-sm text-muted">Not paid yet.</p>}
        </Card>
      )}

      {!upcoming && (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-4 text-sm print:border-0">
          <p className="font-semibold">For {f.name}</p>
          <p>Thank you for joining us at {company.name.replace(/\.$/, "")}{f.location ? ` (${f.location})` : ""} on {formatDate(f.event_date)}. Between {clock(f.start_time)} and {clock(f.end_time)} we sold {formatMoney(t.sales_cents)}, and {f.percent}% of that, <strong>{formatMoney(t.give_cents)}</strong>, goes to you.</p>
          <span className="self-start print:hidden"><PrintButton /></span>
        </div>
      )}

      {write && <EditFundraiser id={f.id} shops={shops}
        initial={{ name: f.name, locationId: f.location_id ?? "", eventDate: f.event_date, startTime: f.start_time, endTime: f.end_time, percent: String(f.percent), contact: f.contact ?? "", notes: f.notes ?? "" }} />}
      <Link href="/fundraisers" className="text-sm text-accent underline print:hidden">All fundraisers</Link>
    </div>
  );
}

export default function FundraiserPage(props: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageHeader title="Fundraiser" />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Body {...props} /></Suspense></PageBody>
    </>
  );
}
