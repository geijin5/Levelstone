import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Star } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { appUrl } from "@/lib/auth/session";
import { feedbackPages, feedbackStats, listFeedback, pastPolls, pollResults, qrSvg } from "@/lib/services/feedback";
import { Card, EmptyState, Table, TBody, Td, Th, THead, Tr, buttonStyles, cn, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { MarkRead, PageControls, PollForm, ClosePoll, TurnOn } from "./controls";

export const metadata: Metadata = { title: "Feedback" };
type SP = Promise<{ show?: string }>;
const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

function Stars({ n }: { n: number }) {
  return <span className="inline-flex" aria-label={`${n} out of 5`} role="img">{[1, 2, 3, 4, 5].map((k) => <Star key={k} aria-hidden className={cn("size-4", k <= n ? "fill-[var(--color-warning-fill)] text-warning" : "text-muted")} />)}</span>;
}

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const canWrite = can(company.role, "write");
  const unreadOnly = sp.show !== "all";
  const [pages, stats, poll, past, rows] = await Promise.all([
    feedbackPages(db, company.id), feedbackStats(db, company.id, shift(today, -30)), pollResults(db, company.id), pastPolls(db, company.id),
    listFeedback(db, company.id, { unread: unreadOnly }),
  ]);
  if (!pages.length) {
    return (
      <EmptyState title="Hear from your customers" icon={<Star aria-hidden />}
        body="Each shop gets a QR code for the counter. Customers scan it to vote for next week’s flavor, suggest their own, and say how their visit was. No app or sign-in for them."
        action={canWrite ? <TurnOn /> : undefined} />
    );
  }
  const base = appUrl();
  const qrs = await Promise.all(pages.map(async (p) => ({ ...p, url: `${base}/f/${p.token}`, svg: await qrSvg(`${base}/f/${p.token}`) })));
  const open = poll && !poll.closed_at ? poll : null;
  const max = Math.max(1, ...(poll?.options.map((o) => o.votes) ?? [1]));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <span><strong className="text-lg">{stats.unread}</strong> new {stats.unread === 1 ? "comment" : "comments"}</span>
        <span>{stats.average != null ? <><strong className="text-lg">{stats.average}</strong> out of 5 from {stats.ratings} {stats.ratings === 1 ? "rating" : "ratings"} in the last 30 days</> : "No ratings in the last 30 days"}</span>
        {stats.by_shop.length > 1 && stats.by_shop.map((b) => <span key={b.location ?? "-"} className="text-muted">{b.location ?? "No shop"}: {b.average ?? "—"} ({b.ratings})</span>)}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={open ? "Flavor poll, open now" : poll ? "Last flavor poll" : "Flavor poll"}>
          <div className="flex flex-col gap-4">
            {poll && (
              <div className="flex flex-col gap-3">
                <p className="font-semibold">{poll.question}</p>
                <ul className="flex flex-col gap-2" aria-label="Votes for each flavor">
                  {poll.options.map((o) => (
                    <li key={o.id} className="flex flex-col gap-1 text-sm">
                      <span className="flex justify-between"><span>{o.label}</span><span className="text-muted">{o.votes} {o.votes === 1 ? "vote" : "votes"}</span></span>
                      <span className="h-2 overflow-hidden rounded-full bg-surface-sunken"><span className="block h-full rounded-full bg-accent" style={{ width: `${(o.votes / max) * 100}%` }} /></span>
                    </li>
                  ))}
                </ul>
                {poll.ideas.length > 0 && (
                  <div className="text-sm"><span className="font-semibold">Customers’ own ideas: </span>{poll.ideas.map((i) => `${i.idea}${i.votes > 1 ? ` (${i.votes})` : ""}`).join(", ")}</div>
                )}
                <p className="text-xs text-muted">{poll.total} {poll.total === 1 ? "answer" : "answers"} since {formatDate(poll.opened_at.slice(0, 10))}{poll.closed_at ? `, closed ${formatDate(poll.closed_at.slice(0, 10))}` : ""}</p>
                {open && canWrite && <ClosePoll pollId={open.id} />}
                {canWrite && poll.options[0]?.votes > 0 && (
                  <Link href={`/stock/menu?feature=${encodeURIComponent(poll.options[0].label)}`} className="text-sm text-accent underline">Make {poll.options[0].label} flavor of the week</Link>
                )}
              </div>
            )}
            {canWrite && !open && <PollForm />}
            {past.length > (poll?.closed_at ? 1 : 0) && (
              <details className="text-sm">
                <summary className="cursor-pointer text-accent">Past polls</summary>
                <ul className="mt-2 flex flex-col gap-1">{past.map((p) => <li key={p.id}>{formatDate(p.opened_at.slice(0, 10))}: {p.question} <span className="text-muted">· {p.votes} votes{p.winner ? `, won by ${p.winner}` : ""}</span></li>)}</ul>
              </details>
            )}
          </div>
        </Card>

        <Card title="QR codes for the counter">
          <div className="flex flex-col gap-4">
            <ul className="grid gap-4 sm:grid-cols-2">
              {qrs.map((q) => (
                <li key={q.id} className="flex flex-col items-center gap-2 rounded-lg border border-border p-3 text-center">
                  <span className="text-sm font-semibold">{q.location ?? company.name}</span>
                  {/* the QR library's own SVG, from our own link */}
                  <div className={cn("w-36 bg-white p-1", !q.enabled && "opacity-40")} dangerouslySetInnerHTML={{ __html: q.svg }} role="img" aria-label={`QR code for ${q.location ?? company.name}’s feedback page`} />
                  {!q.enabled && <span className="text-xs font-semibold text-danger">Paused</span>}
                  {q.enabled && <a href={q.url} target="_blank" rel="noopener" className="text-xs text-accent hover:underline">Open the page</a>}
                  <PageControls pageId={q.id} url={q.url} enabled={q.enabled} canWrite={canWrite} />
                </li>
              ))}
            </ul>
            <Link href="/feedback/print" className={cn(buttonStyles({ variant: "secondary", size: "sm" }), "self-start")}>Print the QR cards</Link>
          </div>
        </Card>
      </div>

      <section aria-labelledby="h-comments" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="h-comments" className="text-base font-semibold">Comments</h2>
          <nav aria-label="Which comments" className="flex gap-1 text-sm">
            <Link href="/feedback" aria-current={unreadOnly ? "page" : undefined} className={cn("rounded-md px-3 py-1.5", unreadOnly ? "bg-surface-sunken font-semibold" : "text-muted")}>New</Link>
            <Link href="/feedback?show=all" aria-current={!unreadOnly ? "page" : undefined} className={cn("rounded-md px-3 py-1.5", !unreadOnly ? "bg-surface-sunken font-semibold" : "text-muted")}>All</Link>
          </nav>
          {canWrite && unreadOnly && rows.length > 0 && <MarkRead ids="all" label="Mark all as read" />}
        </div>
        {!rows.length ? <p className="text-sm text-muted">{unreadOnly ? "No new comments." : "No comments yet."}</p> : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <caption className="sr-only">Customer comments, newest first</caption>
              <THead><tr><Th>When</Th>{pages.length > 1 && <Th>Shop</Th>}<Th>Rating</Th><Th>Comment</Th><Th>From</Th>{canWrite && unreadOnly && <Th><span className="sr-only">Read</span></Th>}</tr></THead>
              <TBody>
                {rows.map((r) => (
                  <Tr key={r.id}>
                    <Td className="whitespace-nowrap">{formatDate(r.created_at.slice(0, 10))}</Td>
                    {pages.length > 1 && <Td>{r.location ?? "—"}</Td>}
                    <Td>{r.rating ? <Stars n={r.rating} /> : <span className="text-muted">—</span>}</Td>
                    <Td className="max-w-96 whitespace-pre-wrap">{r.comment ?? <span className="text-muted">—</span>}</Td>
                    <Td>{r.name ?? ""}{r.contact ? <span className="block text-muted">{r.contact}</span> : r.name ? null : <span className="text-muted">—</span>}</Td>
                    {canWrite && unreadOnly && <Td><MarkRead ids={[r.id]} label="Read" /></Td>}
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function FeedbackAdminPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Feedback" description="Flavor polls and what customers say, from the QR code at each counter." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
