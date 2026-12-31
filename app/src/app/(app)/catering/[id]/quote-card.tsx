"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Mail } from "lucide-react";
import { Button, StatusPill, buttonStyles, formatDate, formatMoney, useToast } from "@/components/ui";
import { CopyText } from "@/components/app/copy-text";
import type { QuoteState } from "@/lib/services/catering-quotes";
import { quoteLinkAction, sendQuoteAction, stopQuoteAction } from "../actions";

/** the quote: a page the customer opens from a link, looks over, and accepts */
export function QuoteCard({ id, q, origin, total, hasEmail, canQuote }: { id: string; q: QuoteState; origin: string; total: number; hasEmail: boolean; canQuote: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const url = q.token ? `${origin}/q/${q.token}` : null;
  const changed = q.answer === "accepted" && q.total_cents != null && q.total_cents !== total;
  const go = async (k: string, fn: () => Promise<{ ok: boolean; message?: string; data?: unknown }>, title: (d: unknown) => string) => {
    setBusy(k);
    const r = await fn();
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: r.message ?? "That didn’t work" });
    toast({ tone: "success", title: title(r.data) });
    router.refresh();
  };
  const day = (s: string | null) => (s ? formatDate(s.slice(0, 10)) : "");
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {q.answer === "accepted" ? <StatusPill status={changed ? "partial" : "accepted"} label={changed ? "Changed since accepted" : "Accepted"} />
          : q.answer === "declined" ? <StatusPill status="rejected" label="Declined" />
          : q.sent_at ? <StatusPill status="sent" label="Waiting for an answer" />
          : url ? <StatusPill status="draft" label="Link ready, not emailed" /> : <StatusPill status="draft" label="Not sent" />}
        {q.answer && <span>{q.name}, {day(q.answered_at)}{q.answer === "accepted" && q.total_cents != null ? `, at ${formatMoney(q.total_cents)}` : ""}</span>}
        {!q.answer && q.sent_at && <span className="text-muted">Emailed {day(q.sent_at)}</span>}
      </div>
      {q.note && <p className="rounded-md bg-surface p-2">“{q.note}”</p>}
      {changed && <p className="text-warning">The order’s total is now {formatMoney(total)}. Email the quote again to ask the customer to accept the new one.</p>}
      {!q.answer && <p className="text-muted">The customer sees the date, place, what’s included, the total and the deposit, and taps Accept. You get an alert when they answer.</p>}
      {url && <p className="break-all text-xs text-muted" aria-label="Quote link">{url}</p>}
      {canQuote && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" loading={busy === "send"} disabled={!hasEmail} onClick={() => go("send", () => sendQuoteAction(id), (to) => `Quote emailed to ${to}`)}><Mail aria-hidden className="size-4" />{q.sent_at || q.answer ? "Email it again" : "Email the quote"}</Button>
          {!url && <Button size="sm" variant="secondary" loading={busy === "link"} onClick={() => go("link", () => quoteLinkAction(id), () => "Link ready: copy it below")}>Make a link to send yourself</Button>}
          {url && <>
            <a href={url} target="_blank" rel="noopener" className={buttonStyles({ variant: "secondary", size: "sm" })}><ExternalLink aria-hidden className="size-4" />Open the quote</a>
            <CopyText value={url} label="Copy the link" />
            <Button size="sm" variant="ghost" loading={busy === "stop"} onClick={() => { if (confirm("Turn the link off? The customer can’t open the quote until you send it again.")) void go("stop", () => stopQuoteAction(id), () => "The quote link is off"); }}>Turn the link off</Button>
          </>}
        </div>
      )}
      {canQuote && !hasEmail && <p className="text-xs text-muted">The customer has no email address, so copy the link and text it, or add an email on the customer.</p>}
    </div>
  );
}
