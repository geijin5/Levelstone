import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Landmark, Upload } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { bankAccounts, listFeed, type FeedTab } from "@/lib/services/banking";
import { listConnections } from "@/lib/services/bank-connections";
import { ACCOUNT_TYPE_LABEL, listAccounts, listContacts } from "@/lib/services/lists";
import { byName } from "@/lib/util/sort";
import { Amount, Banner, Button, EmptyState, Field, Input, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { FeedList } from "./feed-list";

export const metadata: Metadata = { title: "Banking" };
type SP = Promise<{ account?: string; tab?: string; q?: string }>;
const TABS: { key: FeedTab; label: string }[] = [{ key: "for_review", label: "For review" }, { key: "categorized", label: "Categorized" }, { key: "excluded", label: "Excluded" }];

/** S05: what the bank says happened, tied to your books one line at a time */
async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const [accounts, connections] = await Promise.all([bankAccounts(db, company.id), listConnections(db, company.id)]);
  const canWrite = can(company.role, "write");
  if (accounts.length === 0) {
    return (
      <EmptyState icon={<Landmark />} title="No bank or card accounts yet" body="Add the accounts your business banks with, then upload a statement for each. Lines wait for your review, unless a rule you made adds them."
        action={canWrite ? <div className="flex flex-wrap justify-center gap-2"><Link href="/accounting/accounts/new" className={buttonStyles()}>Add an account</Link><Link href="/banking/connections" className={buttonStyles({ variant: "secondary" })}>Connect Square</Link></div> : undefined} />
    );
  }
  const trouble = connections.filter((c) => c.status !== "ok");
  const current = accounts.find((a) => a.account_id === sp.account) ?? accounts.find((a) => a.for_review > 0) ?? accounts[0];
  const tab = TABS.some((t) => t.key === sp.tab) ? (sp.tab as FeedTab) : "for_review";
  const q = sp.q?.trim().slice(0, 100) || null;
  const href = (p: { account?: string; tab?: string; q?: string | null }) => {
    const u = new URLSearchParams({ account: p.account ?? current.account_id });
    const t = p.tab ?? tab;
    if (t !== "for_review") u.set("tab", t);
    if (p.q) u.set("q", p.q);
    return `/banking?${u}`;
  };
  const [rows, all, contacts] = await Promise.all([
    listFeed(db, company.id, { accountId: current.account_id, tab, q }),
    listAccounts(db, company.id),
    Promise.all([listContacts(db, company.id, { kind: "vendor", today }), listContacts(db, company.id, { kind: "customer", today })]),
  ]);
  const rank = (t: string) => (t === "expense" ? 0 : t === "income" ? 1 : t === "bank" || t === "credit_card" ? 2 : 3);
  const categories = all
    .filter((a) => a.is_active && a.id !== current.account_id && a.account_type !== "accounts_receivable" && a.account_type !== "accounts_payable")
    .sort((a, b) => rank(a.account_type) - rank(b.account_type) || byName((x: typeof a) => x.name)(a, b))
    .map((a) => ({ value: a.id, label: a.name, hint: a.account_type === "bank" || a.account_type === "credit_card" ? "Transfer" : ACCOUNT_TYPE_LABEL[a.account_type], transfer: a.account_type === "bank" || a.account_type === "credit_card" }));
  const payees = [
    ...contacts[0].map((v) => ({ value: v.id, label: v.display_name, group: "Vendors" })),
    ...contacts[1].map((c) => ({ value: c.id, label: c.display_name, group: "Customers" })),
  ];
  const diff = current.bank_cents == null ? null : current.bank_cents - current.book_cents;

  return (
    <div className="flex flex-col gap-5">
      {connections.length > 0 && (
        <p className="text-sm text-muted">
          Square payouts are transfers to your bank, not income. <Link href="/banking/square-payouts" className="text-accent underline underline-offset-2">Match each payout to its deposit</Link>. Borrowed from Square? <Link href="/banking/square-loans" className="text-accent underline underline-offset-2">Track the loan</Link>.
        </p>
      )}
      {trouble.length > 0 && (
        <Banner tone="warning" title={trouble.length === 1 ? `${trouble[0].institution_name} needs attention` : `${trouble.length} Square connections need attention`}
          action={<Link href="/banking/connections" className={buttonStyles({ variant: "secondary", size: "sm" })}>Square connection</Link>}>
          New transactions aren’t coming in until it’s fixed. Usually you just need to sign in to Square again.
        </Banner>
      )}
      <ul aria-label="Accounts" className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0">
        {accounts.map((a) => {
          const on = a.account_id === current.account_id;
          return (
            <li key={a.account_id} className="snap-start">
              <Link href={href({ account: a.account_id, tab: "for_review" })} aria-current={on ? "true" : undefined}
                className={cn("flex w-60 flex-col gap-1 rounded-lg border p-4 text-sm hover:bg-surface", on ? "border-accent bg-accent-subtle" : "border-border")}>
                <span className="truncate font-semibold" title={a.name}>{a.name}</span>
                <span className="flex justify-between gap-2 text-muted"><span>{a.account_type === "credit_card" ? "Owed, per the bank" : "Bank balance"}</span>{a.bank_cents == null ? <span>—</span> : <Amount cents={a.bank_cents} />}</span>
                <span className="flex justify-between gap-2 text-muted"><span>In your books</span><Amount cents={a.book_cents} /></span>
                <span className={cn("mt-1 font-semibold", a.for_review ? "text-accent" : "text-muted")}>{a.for_review ? `${a.for_review} to review` : a.connected ? "Connected · all reviewed" : a.bank_account_id ? "All reviewed" : "Nothing imported yet"}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      {diff != null && diff !== 0 && tab === "for_review" && (
        <p className="text-sm text-muted">
          The bank’s balance{current.bank_at ? ` on ${formatDate(current.bank_at)}` : ""} differs from your books by <Amount cents={Math.abs(diff)} />. Reviewing the lines below usually closes the gap.
        </p>
      )}

      <nav aria-label="Bank lines" className="flex gap-6 border-b border-border">
        {TABS.map((t) => (
          <Link key={t.key} href={href({ tab: t.key, q })} aria-current={tab === t.key ? "page" : undefined}
            className={cn("border-b-2 px-1 pb-2 text-sm font-semibold", tab === t.key ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg")}>
            {t.label}{t.key === "for_review" && current.for_review ? <span className="num ml-1 rounded-pill bg-surface-sunken px-1.5 text-xs">{current.for_review}</span> : null}
          </Link>
        ))}
      </nav>

      <form role="search" aria-label="Search bank lines" className="flex max-w-xl items-end gap-2">
        <input type="hidden" name="account" value={current.account_id} />
        {tab !== "for_review" && <input type="hidden" name="tab" value={tab} />}
        <Field label="Description or amount" className="flex-1"><Input type="search" name="q" defaultValue={q ?? ""} maxLength={100} /></Field>
        <Button type="submit" variant="secondary">Search</Button>
        {q && <Link href={href({ q: null })} className={buttonStyles({ variant: "ghost" })}>Clear</Link>}
      </form>

      {rows.length === 0 ? (
        q ? (
          <EmptyState title="No lines match" body="Try part of the description, or the amount without the sign." action={<Link href={href({ q: null })} className={buttonStyles({ variant: "secondary" })}>Show all</Link>} />
        ) : tab === "for_review" ? (
          current.connected ? (
            <EmptyState icon={<Landmark />} title="All caught up" body="Every line from your bank is in your books. New ones arrive here on their own as they clear." />
          ) : current.bank_account_id ? (
            <EmptyState icon={<Landmark />} title="All caught up" body="Every bank line is in your books. Upload the next statement whenever you’re ready; nothing is added until you say so."
              action={canWrite ? <Link href={`/banking/upload?account=${current.account_id}`} className={buttonStyles({ variant: "secondary" })}>Upload a statement</Link> : undefined} />
          ) : (
            <EmptyState icon={<Upload />} title={`Nothing imported for ${current.name} yet`} body="Download a statement from your bank's website (CSV, QFX or OFX) and upload it. Each line then waits here for you to file it."
              action={canWrite ? <Link href={`/banking/upload?account=${current.account_id}`} className={buttonStyles()}>Upload a statement</Link> : undefined} />
          )
        ) : (
          <EmptyState title={tab === "categorized" ? "Nothing categorized yet" : "Nothing excluded"} body={tab === "categorized" ? "Lines you add or match show up here, with what they became." : "Lines you leave out of your books, like duplicates or personal spending, show up here."} />
        )
      ) : (
        <FeedList key={`${current.account_id}-${tab}`} rows={rows} tab={tab} canWrite={canWrite} isCard={current.account_type === "credit_card"} categories={categories} payees={payees} capped={rows.length === 300} />
      )}
    </div>
  );
}

export default function BankingPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader
        title="Banking"
        description="Bring in your bank's transactions and file each one in your books"
        actions={<><Link href="/banking/cleanup" className={buttonStyles({ variant: "secondary" })}>Clean up</Link><Link href="/banking/rules" className={buttonStyles({ variant: "secondary" })}>Rules</Link><Link href="/banking/connections" className={buttonStyles({ variant: "secondary" })}>Square connection</Link><Link href="/banking/upload" className={buttonStyles()}>Upload transactions</Link></>}
      />
      <PageBody><Suspense fallback={<TableSkeleton />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
