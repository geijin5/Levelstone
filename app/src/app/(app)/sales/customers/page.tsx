import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Users } from "lucide-react";
import { appContext } from "@/lib/context";
import { listContacts } from "@/lib/services/lists";
import { can } from "@/lib/auth/permissions";
import { Amount, EmptyState, Input, Table, TBody, Td, Th, THead, Tr, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Customers" };
type SP = Promise<{ q?: string; inactive?: string }>;

async function CustomerList({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const { q, inactive } = await searchParams;
  const rows = await listContacts(db, company.id, { kind: "customer", q, today, includeInactive: inactive === "1" });
  const canWrite = can(company.role, "write");
  const overdue = rows.filter((c) => Number(c.overdue_cents) > 0);
  const open = rows.filter((c) => Number(c.open_cents) > 0);
  const sum = (xs: typeof rows, k: "open_cents" | "overdue_cents") => xs.reduce((s, c) => s + Number(c[k]), 0);
  if (rows.length === 0) {
    return q ? (
      <EmptyState title={`No customers match “${q}”`} body="Check the spelling, or search by company name." action={<Link href="/sales/customers" className={buttonStyles({ variant: "secondary" })}>Clear search</Link>} />
    ) : (
      <EmptyState icon={<Users />} title="No customers yet" body="Add one here, or while you write an invoice." action={canWrite ? <Link href="/sales/customers/new" className={buttonStyles()}>Add a customer</Link> : undefined} />
    );
  }
  return (
    <div className="flex flex-col gap-4">
    <dl className="grid grid-cols-2 gap-4 sm:max-w-md">
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted">{overdue.length} overdue</dt><dd><Amount cents={sum(overdue, "overdue_cents")} tone={overdue.length ? "danger" : "muted"} className="text-lg font-bold" /></dd></div>
      <div className="rounded-lg border border-border p-3"><dt className="text-xs text-muted">{open.length} with open invoices</dt><dd><Amount cents={sum(open, "open_cents")} className="text-lg font-bold" /></dd></div>
    </dl>
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <caption className="sr-only">Customers</caption>
        <THead><tr><Th>Name</Th><Th>Company</Th><Th>Email</Th><Th numeric>Overdue</Th><Th numeric>Open balance</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
        <TBody>
          {rows.map((c) => (
            <Tr key={c.id}>
              <Td className="max-w-72 font-semibold">
                <Link href={`/sales/customers/${c.id}`} className="block truncate text-accent underline-offset-2 hover:underline" title={c.display_name}>{c.display_name}</Link>
                {!c.is_active && <span className="text-xs font-normal text-muted">Inactive</span>}
              </Td>
              <Td className="max-w-56 truncate text-muted">{c.company_name}</Td>
              <Td className="max-w-64 truncate text-muted">{c.emails[0]}</Td>
              <Td numeric><Amount cents={Number(c.overdue_cents)} tone={Number(c.overdue_cents) ? "danger" : "muted"} /></Td>
              <Td numeric><Amount cents={Number(c.open_cents)} tone={Number(c.open_cents) ? "default" : "muted"} /></Td>
              <Td className="whitespace-nowrap text-right">{canWrite && c.is_active && <>
                <Link href={`/sales/invoices/new?customer=${c.id}`} className="text-accent hover:underline">Invoice<span className="sr-only"> {c.display_name}</span></Link>
                {Number(c.open_cents) > 0 && <> · <Link href={`/sales/payments/new?customer=${c.id}`} className="text-accent hover:underline">Receive payment<span className="sr-only"> from {c.display_name}</span></Link></>}
              </>}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
    </div>
  );
}

export default function CustomersPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Customers" description="Who owes you, and how much" actions={<><Link href="/settings/import?kind=customers" className={buttonStyles({ variant: "ghost" })}>Import</Link><Link href="/sales/invoices/new" className={buttonStyles({ variant: "secondary" })}>New invoice</Link><Link href="/sales/customers/new" className={buttonStyles()}>New customer</Link></>} />
      <PageBody className="flex flex-col gap-4">
        <form role="search" className="flex flex-wrap items-center gap-4">
          <label htmlFor="cq" className="sr-only">Search customers</label>
          <div className="w-full max-w-sm">
            <Suspense fallback={<Input id="cq" name="q" placeholder="Search customers" />}>
              <SearchBox searchParams={searchParams} />
            </Suspense>
          </div>
          <Suspense fallback={null}><InactiveToggle searchParams={searchParams} /></Suspense>
        </form>
        <Suspense fallback={<TableSkeleton />}><CustomerList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}

async function InactiveToggle({ searchParams }: { searchParams: SP }) {
  const { inactive, q } = await searchParams;
  const on = inactive === "1";
  const href = `/sales/customers?${new URLSearchParams({ ...(q ? { q } : {}), ...(on ? {} : { inactive: "1" }) })}`;
  return (
    <>
      {on && <input type="hidden" name="inactive" value="1" />}
      <Link href={href} className="text-sm text-accent underline underline-offset-2">{on ? "Hide inactive customers" : "Show inactive customers"}</Link>
    </>
  );
}

async function SearchBox({ searchParams }: { searchParams: SP }) {
  const { q } = await searchParams;
  return <Input id="cq" name="q" placeholder="Search customers" defaultValue={q} />;
}
