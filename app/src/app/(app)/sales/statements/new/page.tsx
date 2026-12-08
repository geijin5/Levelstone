import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { customerStatement, statementCustomers } from "@/lib/services/statements";
import { Amount, Button, Card, EmptyState, Field, Select, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { EmailStatement } from "./email-statement";

export const metadata: Metadata = { title: "Statement" };
type SP = Promise<{ customer?: string }>;

/** S55: a customer's statement (what they owe today), to download or email */
async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const customers = await statementCustomers(db, company.id);
  const picked = isUuid(sp.customer) ? sp.customer : customers.find((c) => c.open_cents > 0)?.id ?? null;
  const s = picked ? await customerStatement(db, company.id, picked, today) : null;
  if (!customers.length) return <EmptyState title="No customers yet" body="Add a customer and invoice them; their statement shows what they owe." action={<Link href="/sales/customers/new" className={buttonStyles()}>New customer</Link>} />;
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <form className="flex flex-wrap items-end gap-3" aria-label="Choose a customer">
        <Field label="Customer" className="min-w-72">
          <Select name="customer" defaultValue={picked ?? ""}>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.display_name}{c.open_cents ? ` (${(c.open_cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })})` : ""}</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="secondary">Show statement</Button>
      </form>
      {s && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card title="Amount due"><Amount cents={Math.max(0, s.dueCents)} className="text-xl font-bold" /></Card>
            <Card title="Overdue"><Amount cents={s.overdueCents} tone={s.overdueCents ? "danger" : "muted"} className="text-xl font-bold" /></Card>
            <Card title="Unused credit"><Amount cents={s.creditCents} tone={s.creditCents ? "default" : "muted"} className="text-xl font-bold" /></Card>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border bg-bg">
            <Table>
              <caption className="sr-only">Statement for {s.customer.name} as of {formatDate(s.asOf)}</caption>
              <THead><tr><Th>Item</Th><Th className="hidden sm:table-cell">Due</Th><Th numeric className="hidden sm:table-cell">Total</Th><Th numeric>Still owed</Th></tr></THead>
              <TBody>
                {s.items.length === 0 && <Tr><Td colSpan={4} className="text-muted">Nothing open. {s.customer.name} owes nothing today.</Td></Tr>}
                {s.items.map((i) => (
                  <Tr key={i.id}>
                    <Td>
                      <Link href={i.kind === "invoice" ? `/sales/invoices/${i.id}` : `/sales/${i.label.startsWith("Unused payment") ? "payments" : "credit-memos"}/${i.id}`} className="text-accent underline-offset-2 hover:underline">{i.label}</Link>
                      {i.overdue && <span className="block text-xs text-danger">{i.days_late} day{i.days_late === 1 ? "" : "s"} overdue</span>}
                    </Td>
                    <Td className="num hidden sm:table-cell">{i.due_date ? formatDate(i.due_date) : ""}</Td>
                    <Td numeric className="hidden sm:table-cell"><Amount cents={i.total_cents} /></Td>
                    <Td numeric><Amount cents={i.open_cents} /></Td>
                  </Tr>
                ))}
              </TBody>
              <TFoot><tr><Td className="font-semibold">Amount due</Td><Td className="hidden sm:table-cell" /><Td className="hidden sm:table-cell" /><Td numeric className="font-semibold"><Amount cents={s.dueCents} /></Td></tr></TFoot>
            </Table>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={`/sales/statements/pdf?customer=${s.customer.id}`} className={buttonStyles({ variant: "secondary" })} download><Download aria-hidden className="size-4" />Download PDF</a>
            <Link href={`/sales/customers/${s.customer.id}`} className={buttonStyles({ variant: "ghost" })}>Open {s.customer.name}</Link>
          </div>
          {can(company.role, "write") && <EmailStatement key={s.customer.id} customerId={s.customer.id} name={s.customer.name} defaultTo={s.customer.emails.join(", ")} />}
        </>
      )}
    </div>
  );
}

export default function StatementPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Statement" description="What a customer owes today: every open invoice and any unused credit, as a PDF to download or email" />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
