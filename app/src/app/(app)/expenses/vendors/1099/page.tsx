import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { appContext } from "@/lib/context";
import { summary1099 } from "@/lib/services/form-1099";
import { Amount, Banner, EmptyState, Table, TBody, Td, TFoot, Th, THead, Tr, buttonStyles, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "1099 summary" };
type SP = Promise<{ year?: string }>;

/** what you paid each 1099 vendor in a calendar year, and who needs a 1099-NEC */
async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const thisYear = Number(today.slice(0, 4));
  // in January to March you're filing for last year
  const fallback = Number(today.slice(5, 7)) <= 3 ? thisYear - 1 : thisYear;
  const year = /^\d{4}$/.test(sp.year ?? "") && Math.abs(Number(sp.year) - thisYear) <= 10 ? Number(sp.year) : fallback;
  const s = await summary1099(db, company.id, year);
  const need = s.rows.filter((r) => r.needs_form);
  const gaps = need.filter((r) => r.missing.length);
  const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  return (
    <div className="flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Year" className="flex gap-1">
          {[thisYear - 2, thisYear - 1, thisYear].map((y) => (
            <Link key={y} href={`/expenses/vendors/1099?year=${y}`} aria-current={y === year ? "page" : undefined}
              className={cn("rounded-md px-3 py-1.5 text-sm", y === year ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{y}</Link>
          ))}
        </nav>
        {s.rows.length > 0 && <a href={`/expenses/vendors/1099/export?year=${year}`} className={buttonStyles({ variant: "secondary", size: "sm" })} download><Download aria-hidden className="size-4" />Download for your preparer (CSV)</a>}
      </div>
      <p className="text-sm text-muted">
        Vendors you paid {money(s.thresholdCents)} or more in {year} by check, cash or bank transfer need a 1099-NEC, due to them and the IRS by January 31.
        Card payments don’t count: the card company reports those. Only vendors marked “Gets a 1099” are listed.
      </p>
      {gaps.length > 0 && (
        <Banner tone="warning" title={`${gaps.length} vendor${gaps.length === 1 ? " needs" : "s need"} details before you can file`}>
          {gaps.map((g) => <span key={g.id} className="block"><Link href={`/expenses/vendors/${g.id}/edit`} className="underline underline-offset-2">{g.name}</Link>: add the {g.missing.join(" and ")}.</span>)}
        </Banner>
      )}
      {s.rows.length === 0 ? (
        <EmptyState title="No vendors are marked for a 1099" body="Open a vendor you pay for work, such as a contractor, and tick “Track payments for a 1099”." action={<Link href="/expenses/vendors" className={buttonStyles({ variant: "secondary" })}>Vendors</Link>} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-bg">
          <Table>
            <caption className="sr-only">1099 summary for {year}</caption>
            <THead><tr><Th>Vendor</Th><Th className="hidden md:table-cell">Tax ID</Th><Th numeric>Counted</Th><Th numeric className="hidden sm:table-cell">By card</Th><Th>1099-NEC</Th></tr></THead>
            <TBody>
              {s.rows.map((r) => (
                <Tr key={r.id}>
                  <Td><Link href={`/expenses/vendors/${r.id}`} className="text-accent underline-offset-2 hover:underline">{r.name}</Link>{r.legal_name && r.legal_name !== r.name && <span className="block text-xs text-muted">{r.legal_name}</span>}</Td>
                  <Td className="hidden md:table-cell">{r.tax_id_masked ?? <span className="text-muted">None</span>}</Td>
                  <Td numeric><Amount cents={r.counted_cents} /></Td>
                  <Td numeric className="hidden sm:table-cell"><Amount cents={r.card_cents} tone="muted" /></Td>
                  <Td>{r.needs_form ? <span className="font-semibold">Needed</span> : <span className="text-muted">Not needed</span>}</Td>
                </Tr>
              ))}
            </TBody>
            <TFoot><tr><Td className="font-semibold">{need.length} need{need.length === 1 ? "s" : ""} a 1099</Td><Td className="hidden md:table-cell" /><Td numeric className="font-semibold"><Amount cents={s.rows.reduce((a, r) => a + r.counted_cents, 0)} /></Td><Td className="hidden sm:table-cell" /><Td /></tr></TFoot>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function Page1099({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="1099 summary" description="Who you paid enough to need a 1099-NEC, for your tax preparer" actions={<Link href="/expenses/vendors" className={buttonStyles({ variant: "secondary" })}>Vendors</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={5} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
