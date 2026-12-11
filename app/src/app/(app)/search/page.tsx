import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { appContext } from "@/lib/context";
import { searchBooks } from "@/lib/services/search";
import { Amount, Button, EmptyState, Input, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";

export const metadata: Metadata = { title: "Search" };
type SP = Promise<{ q?: string }>;

/** S04: everything in the books that matches, grouped */
async function Results({ searchParams }: { searchParams: SP }) {
  const { db, company } = await appContext();
  const q = (await searchParams).q?.trim().slice(0, 100) ?? "";
  if (!q) {
    return <EmptyState icon={<Search />} title="Search your books" body="Type a name, an invoice or check number, a memo, or an amount like 37.50." />;
  }
  const groups = await searchBooks(db, company.id, q);
  if (groups.length === 0) {
    return <EmptyState icon={<Search />} title={`Nothing matches “${q}”`} body="Check the spelling, try part of a name, or search for the amount." />;
  }
  const count = groups.reduce((n, g) => n + g.hits.length, 0);
  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm text-muted" role="status">{count === 1 ? "1 match" : `${count}${groups.some((g) => g.more) ? "+" : ""} matches`} for “{q}”</p>
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`sg-${g.key}`}>
          <h2 id={`sg-${g.key}`} className="mb-2 text-sm font-semibold text-muted">{g.title}</h2>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {g.hits.map((h) => (
              <li key={h.id}>
                <Link href={h.href} className="flex items-center gap-4 px-4 py-3 hover:bg-surface-sunken focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-accent" title={h.title}>{h.title}</p>
                    {(h.detail || h.date) && <p className="truncate text-xs text-muted">{[h.date && formatDate(h.date), h.detail].filter(Boolean).join(" · ")}</p>}
                  </div>
                  {h.cents != null && <Amount cents={h.cents} className="shrink-0" />}
                </Link>
              </li>
            ))}
          </ul>
          {g.more && <p className="mt-2 text-xs text-muted">Showing the first 25. Add more words to narrow it down.</p>}
        </section>
      ))}
    </div>
  );
}

async function Box({ searchParams }: { searchParams: SP }) {
  const { q } = await searchParams;
  return <Input id="sq" type="search" name="q" defaultValue={q ?? ""} maxLength={100} placeholder="Names, numbers, memos or amounts" autoFocus={!q} />;
}

export default function SearchPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Search" description="Transactions, customers and vendors, products, accounts and bank lines" />
      <PageBody className="flex flex-col gap-6">
        <form role="search" action="/search" className="flex max-w-xl gap-2">
          <label htmlFor="sq" className="sr-only">Search your books</label>
          <div className="flex-1">
            <Suspense fallback={<Input id="sq" type="search" name="q" placeholder="Names, numbers, memos or amounts" />}>
              <Box searchParams={searchParams} />
            </Suspense>
          </div>
          <Button type="submit">Search</Button>
        </form>
        <Suspense fallback={<TableSkeleton />}><Results searchParams={searchParams} /></Suspense>
      </PageBody>
    </>
  );
}
