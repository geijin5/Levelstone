"use client";
import * as React from "react";
import { Amount, Button, formatDate } from "@/components/ui";
import type { ReceiptMatch } from "@/lib/services/receipt-match";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";

type Wanted = { amountCents: number | null; date: string; vendorId: string | null };
const keyOf = (w: Wanted) => `${w.amountCents}|${w.date}|${w.vendorId ?? ""}`;

/**
 * "Is this one already in your books?": expenses and bills of the same amount near the receipt's date,
 * looked up again as the form changes. `first` is what the server already found, if it looked.
 */
export function useReceiptMatches(w: Wanted, first?: ReceiptMatch[]): ReceiptMatch[] {
  const key = keyOf(w);
  const [found, setFound] = React.useState<{ key: string; list: ReceiptMatch[] }>({ key: first ? key : "", list: first ?? [] });
  const { amountCents, date, vendorId } = w;
  React.useEffect(() => {
    if (found.key === key || !amountCents || amountCents <= 0 || !date) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/receipts/matches?${new URLSearchParams({ amount: String(amountCents), date, vendor: vendorId ?? "" })}`, { signal: stop.signal, redirect: "manual" });
        if (r.ok) setFound({ key, list: (await r.json()) as ReceiptMatch[] });
      } catch { /* only a hint: without it, the form works as before */ }
    }, 350);
    return () => { clearTimeout(t); stop.abort(); };
  }, [found.key, key, amountCents, date, vendorId]);
  // what was found for another amount says nothing about this one
  return found.key === key ? found.list : [];
}

export function ReceiptMatches({ matches, busy, onUse }: { matches: ReceiptMatch[]; busy: boolean; onUse: (m: ReceiptMatch) => void }) {
  if (!matches.length) return null;
  return (
    <section aria-label="Already in your books?" role="region" className="flex flex-col gap-2 rounded-md border border-info/30 bg-info-subtle p-3 text-sm">
      <p className="font-semibold text-info">Already in your books?</p>
      <p>{matches.length === 1 ? "There’s one with this amount." : "These have the same amount."} If the receipt is for it, attach it there, so it isn’t counted twice.</p>
      <ul className="flex flex-col gap-2">
        {matches.map((m) => {
          const what = `${TYPE_LABEL[m.txn_type]} ${formatDate(m.txn_date)}`;
          return (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-bg p-2 text-fg">
              <span className="min-w-0 flex-1 basis-48">
                <a href={txnHref(m.txn_type, m.id)} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">{what}<span className="sr-only"> (opens in a new tab)</span></a>, <Amount cents={m.total_cents} />
                <span className="block text-xs text-muted">{[m.payee, m.category, m.account && `from ${m.account}`].filter(Boolean).join(" · ")}{m.has_files ? " · already has a file" : ""}</span>
              </span>
              <Button type="button" size="sm" disabled={busy} onClick={() => onUse(m)}>Attach to this<span className="sr-only">: {what}</span></Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
