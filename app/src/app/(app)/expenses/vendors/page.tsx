import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Truck } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listVendors, purchasesMoneyBar } from "@/lib/services/purchases";
import { Amount, EmptyState, Input, Table, TBody, Td, Th, THead, Tr, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ExpensesTabs } from "../tabs";

export const metadata: Metadata = { title: "Vendors" };
type SP = Promise<{ q?: string; inactive?: string }>;

/** S28: who you pay and what you owe them */
async function VendorList({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const { q, inactive } = await searchParams;
  const [rows, bar] = await Promise.all([listVendors(db, company.id, { today, q, includeInactive: inactive === "1" }), purchasesMoneyBar(db, company.id, today)]);
  const canWrite = can(company.role, "write");
  const money = (
    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:max-w-3xl">
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted">{bar.overdue_n} overdue {bar.overdue_n === 1 ? "bill" : "bills"}</dt><dd><Amount cents={bar.overdue_c} tone={bar.overdue_n ? "danger" : "muted"} className="text-lg font-bold" /></dd></div>
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted">{bar.open_n} open {bar.open_n === 1 ? "bill" : "bills"}, not yet due</dt><dd><Amount cents={bar.open_c} className="text-lg font-bold" /></dd></div>
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted">Paid in the last 30 days</dt><dd><Amount cents={bar.paid_c} tone="success" className="text-lg font-bold" /></dd></div>
    </dl>
  );
  if (rows.length === 0) {
    return q ? (
      <EmptyState title={`No vendors match “${q}”`} body="Check the spelling, or search by company name or email." action={<Link href="/expenses/vendors" className={buttonStyles({ variant: "secondary" })}>Clear search</Link>} />
    ) : (
      <EmptyState icon={<Truck />} title="No vendors yet" body="Add the people and companies you buy from. You can also add one while entering a bill or expense." action={canWrite ? <Link href="/expenses/vendors/new" className={buttonStyles()}>Add a vendor</Link> : undefined} />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {money}
      <div className="rounded-lg border border-border">
        <Table>
          <caption className="sr-only">Vendors</caption>
          <THead><tr><Th>Name</Th><Th className="hidden md:table-cell">Company</Th><Th className="hidden lg:table-cell">Email</Th><Th numeric className="hidden sm:table-cell">Overdue</Th><Th numeric>Open balance</Th><Th className="hidden sm:table-cell"><span className="sr-only">Actions</span></Th></tr></THead>
          <TBody>
            {rows.map((v) => (
              <Tr key={v.id}>
                <Td className="max-w-72 font-semibold">
                  <Link href={`/expenses/vendors/${v.id}`} className="block text-accent wrap-anywhere underline-offset-2 hover:underline sm:truncate" title={v.display_name}>{v.display_name}</Link>
                  {!v.is_active && <span className="text-xs font-normal text-muted">Inactive</span>}
                  {v.track_1099 && <span className="text-xs font-normal text-muted">{!v.is_active ? " · " : ""}1099</span>}
                </Td>
                <Td className="hidden max-w-56 truncate text-muted md:table-cell">{v.company_name}</Td>
                <Td className="hidden max-w-64 truncate text-muted lg:table-cell">{v.emails[0]}</Td>
                <Td numeric className="hidden sm:table-cell"><Amount cents={v.overdue_cents} tone={v.overdue_cents ? "danger" : "muted"} /></Td>
                <Td numeric><Amount cents={v.open_cents} tone={v.open_cents ? "default" : "muted"} /></Td>
                <Td className="hidden whitespace-nowrap text-right sm:table-cell">{canWrite && v.is_active && <>
                  <Link href={`/expenses/bills/new?vendor=${v.id}`} className="text-accent hover:underline">Enter bill<span className="sr-only"> from {v.display_name}</span></Link>
                  {v.open_cents > 0 && <> · <Link href={`/expenses/pay-bills?vendor=${v.id}`} className="text-accent hover:underline">Pay<span className="sr-only"> {v.display_name}</span></Link></>}
                </>}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </div>
  );
}

export default function VendorsPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Vendors" description="Who you pay, and what you owe them" actions={<><Link href="/expenses/vendors/1099" className={buttonStyles({ variant: "ghost" })}>1099 summary</Link><Link href="/settings/import?kind=vendors" className={buttonStyles({ variant: "ghost" })}>Import</Link><Link href="/expenses/bills/new" className={buttonStyles({ variant: "secondary" })}>Enter a bill</Link><Link href="/expenses/vendors/new" className={buttonStyles()}>New vendor</Link></>} />
      <PageBody className="flex flex-col gap-4">
        <ExpensesTabs current="vendors" />
        <form role="search" className="flex flex-wrap items-center gap-4">
          <label htmlFor="vq" className="sr-only">Search vendors</label>
          <div className="w-full max-w-sm">
            <Suspense fallback={<Input id="vq" name="q" placeholder="Search vendors" />}><SearchBox searchParams={searchParams} /></Suspense>
          </div>
          <Suspense fallback={null}><InactiveToggle searchParams={searchParams} /></Suspense>
        </form>
        <Suspense fallback={<TableSkeleton />}><VendorList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}

async function InactiveToggle({ searchParams }: { searchParams: SP }) {
  const { inactive, q } = await searchParams;
  const on = inactive === "1";
  const href = `/expenses/vendors?${new URLSearchParams({ ...(q ? { q } : {}), ...(on ? {} : { inactive: "1" }) })}`;
  return (
    <>
      {on && <input type="hidden" name="inactive" value="1" />}
      <Link href={href} className="text-sm text-accent underline underline-offset-2">{on ? "Hide inactive vendors" : "Show inactive vendors"}</Link>
    </>
  );
}

async function SearchBox({ searchParams }: { searchParams: SP }) {
  const { q } = await searchParams;
  return <Input id="vq" name="q" placeholder="Search vendors" defaultValue={q} />;
}
