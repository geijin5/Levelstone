import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Users } from "lucide-react";
import { appContext } from "@/lib/context";
import { listContacts } from "@/lib/services/lists";
import { Amount, EmptyState, Input, Table, TBody, Td, Th, THead, Tr, buttonStyles } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Customers" };
type SP = Promise<{ q?: string }>;

async function CustomerList({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const { q } = await searchParams;
  const rows = await listContacts(db, company.id, { kind: "customer", q, today });
  if (rows.length === 0) {
    return q ? (
      <EmptyState title={`No customers match “${q}”`} body="Check the spelling, or search by company name." action={<Link href="/sales/customers" className={buttonStyles({ variant: "secondary" })}>Clear search</Link>} />
    ) : (
      <EmptyState icon={<Users />} title="No customers yet" body="Add one while you write an invoice, or from here." action={<Link href="/sales/invoices/new" className={buttonStyles()}>Create an invoice</Link>} />
    );
  }
  return (
    <div className="rounded-lg border border-border">
      <Table>
        <THead><tr><Th>Name</Th><Th>Company</Th><Th>Email</Th><Th numeric>Overdue</Th><Th numeric>Open balance</Th><Th><span className="sr-only">Actions</span></Th></tr></THead>
        <TBody>
          {rows.map((c) => (
            <Tr key={c.id}>
              <Td className="max-w-72 font-semibold"><span className="block truncate" title={c.display_name}>{c.display_name}</span></Td>
              <Td className="max-w-56 truncate text-muted">{c.company_name}</Td>
              <Td className="max-w-64 truncate text-muted">{c.emails[0]}</Td>
              <Td numeric><Amount cents={c.overdue_cents} tone={c.overdue_cents ? "danger" : "muted"} /></Td>
              <Td numeric><Amount cents={c.open_cents} tone={c.open_cents ? "default" : "muted"} /></Td>
              <Td className="whitespace-nowrap text-right">
                <Link href={`/sales/invoices/new?customer=${c.id}`} className="text-accent hover:underline">Invoice<span className="sr-only"> {c.display_name}</span></Link>
                {c.open_cents > 0 && <> · <Link href={`/sales/payments/new?customer=${c.id}`} className="text-accent hover:underline">Receive payment<span className="sr-only"> from {c.display_name}</span></Link></>}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

export default function CustomersPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Customers" description="Who owes you, and how much" actions={<Link href="/sales/invoices/new" className={buttonStyles()}>New invoice</Link>} />
      <PageBody className="flex flex-col gap-4">
        <form role="search" className="max-w-sm">
          <label htmlFor="cq" className="sr-only">Search customers</label>
          <Suspense fallback={<Input id="cq" name="q" placeholder="Search customers" />}>
            <SearchBox searchParams={searchParams} />
          </Suspense>
        </form>
        <Suspense fallback={<TableSkeleton />}><CustomerList searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}

async function SearchBox({ searchParams }: { searchParams: SP }) {
  const { q } = await searchParams;
  return <Input id="cq" name="q" placeholder="Search customers" defaultValue={q} />;
}
