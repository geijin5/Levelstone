import Link from "next/link";
import { cn, focusRing, formatMoney } from "@/components/ui";

type Seg = { key: "estimate" | "unbilled" | "overdue" | "open" | "paid"; label: string; count: number; cents: number; filter: string };
const color = { estimate: "bg-seg-estimate", unbilled: "bg-seg-unbilled", overdue: "bg-seg-overdue", open: "bg-seg-open", paid: "bg-seg-paid" };

/**
 * Server-rendered money bar: each segment is a link that filters the list (works without JS).
 * Same look as the MoneyBar primitive; aria-current marks the active filter.
 */
export function MoneyBarLinks({ segments, active, base }: { segments: Seg[]; active: string | null; base: string }) {
  const total = segments.reduce((s, x) => s + Math.max(x.cents, 0), 0) || 1;
  return (
    <nav aria-label="Money owed to you" className="flex w-full flex-col gap-2 sm:flex-row sm:gap-1">
      {segments.map((s) => {
        const on = active === s.filter;
        return (
          <Link
            key={s.key}
            href={on ? base : `${base}?status=${s.filter}`}
            aria-current={on ? "true" : undefined}
            style={{ flexGrow: Math.max(s.cents / total, 0.15) }}
            className={cn("flex min-w-0 basis-0 flex-col gap-1 rounded-sm p-1 hover:bg-surface aria-[current=true]:bg-surface-sunken", focusRing)}
          >
            <span className="num truncate text-base font-bold text-fg">{formatMoney(s.cents)}</span>
            <span className="truncate text-xs text-muted">{s.count} {s.label}</span>
            <span aria-hidden className={cn("h-2 w-full rounded-pill", color[s.key])} />
          </Link>
        );
      })}
    </nav>
  );
}
