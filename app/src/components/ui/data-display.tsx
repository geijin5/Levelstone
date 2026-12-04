import * as React from "react";
import { cn, focusRing } from "./cn";
import { formatMoney } from "./format";

/** widget / section container */
export function Card({ title, action, children, className }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border border-border bg-bg p-5 shadow-card", className)}>
      {(title || action) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold text-fg">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** label + big number (dashboard KPIs, reconcile summary) */
export function Stat({ label, cents, hint, size = "md" }: { label: string; cents: number; hint?: React.ReactNode; size?: "md" | "lg" }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted">{label}</span>
      <span className={cn("num font-bold text-fg", size === "lg" ? "text-xl" : "text-lg")}>{formatMoney(cents)}</span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );
}

/**
 * Reconcile summary (S11): statement balance, cleared balance, difference. The difference turns
 * success at zero, and is announced (aria-live) so a screen-reader user hears it reach zero.
 */
export function DifferenceWidget({ statementCents, clearedCents }: { statementCents: number; clearedCents: number }) {
  const diff = statementCents - clearedCents;
  const zero = diff === 0;
  return (
    <div className="flex flex-wrap items-end gap-x-10 gap-y-4 rounded-lg border border-border bg-bg px-6 py-4 shadow-card">
      <Stat label="Statement ending balance" cents={statementCents} />
      <span aria-hidden className="hidden pb-1 text-lg text-muted sm:inline">−</span>
      <Stat label="Cleared balance" cents={clearedCents} />
      <span aria-hidden className="hidden pb-1 text-lg text-muted sm:inline">=</span>
      <div className="flex flex-col gap-0.5" aria-live="polite">
        <span className="text-xs text-muted">Difference</span>
        <span className={cn("num text-xl font-bold", zero ? "text-success" : "text-fg")}>{formatMoney(diff)}</span>
        <span className={cn("text-xs", zero ? "text-success" : "text-muted")}>{zero ? "Balanced: ready to finish" : "Tick items until this is zero"}</span>
      </div>
    </div>
  );
}

export type Segment = { key: "estimate" | "unbilled" | "overdue" | "open" | "paid"; label: string; count: number; cents: number };
const segColor = { estimate: "bg-seg-estimate", unbilled: "bg-seg-unbilled", overdue: "bg-seg-overdue", open: "bg-seg-open", paid: "bg-seg-paid" };

/**
 * Money bar (S16, S28): segments sized by amount, each a toggle button that filters the list.
 * Text carries the meaning; colour only groups. aria-pressed shows the active filter.
 */
export function MoneyBar({ segments, active, onSelect }: { segments: Segment[]; active?: Segment["key"] | null; onSelect?: (k: Segment["key"] | null) => void }) {
  const total = segments.reduce((s, x) => s + Math.max(x.cents, 0), 0) || 1;
  return (
    <div role="group" aria-label="Filter by status" className="flex w-full gap-1">
      {segments.map((s) => (
        <button
          key={s.key}
          type="button"
          aria-pressed={active === s.key}
          onClick={() => onSelect?.(active === s.key ? null : s.key)}
          style={{ flexGrow: Math.max(s.cents / total, 0.12) }}
          className={cn("group flex min-w-0 basis-0 flex-col items-start gap-1 rounded-sm p-1 text-left hover:bg-surface aria-pressed:bg-surface-sunken", focusRing)}
        >
          <span className="num truncate text-base font-bold text-fg">{formatMoney(s.cents)}</span>
          <span className="truncate text-xs text-muted">
            {s.count} {s.label}
          </span>
          <span aria-hidden className={cn("h-2 w-full rounded-pill", segColor[s.key])} />
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: React.ReactNode; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border-strong px-6 py-12 text-center">
      {icon && <div aria-hidden className="mb-1 grid size-12 place-items-center rounded-pill bg-surface-sunken text-muted [&>svg]:size-6">{icon}</div>}
      <h3 className="text-base font-semibold text-fg">{title}</h3>
      {body && <p className="max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** loading placeholder; the container sets aria-busy, skeletons are hidden from AT */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-sm bg-surface-sunken", className)} />;
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex items-center gap-3 text-sm">
      {steps.map((s, i) => {
        const state = i < current ? "done" : i === current ? "current" : "todo";
        return (
          <li key={s} className="flex items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
            <span
              className={cn(
                "num grid size-6 place-items-center rounded-pill text-xs font-semibold",
                state === "done" && "bg-accent text-on-accent",
                state === "current" && "border-2 border-accent text-accent",
                state === "todo" && "border border-border-strong text-muted",
              )}
            >
              {state === "done" ? "✓" : i + 1}
            </span>
            <span className={cn(state === "todo" ? "text-muted" : "text-fg", state === "current" && "font-semibold")}>
              {s}
              <span className="sr-only">{state === "done" ? " (done)" : state === "todo" ? " (not started)" : ""}</span>
            </span>
            {i < steps.length - 1 && <span aria-hidden className="h-px w-8 bg-border-strong" />}
          </li>
        );
      })}
    </ol>
  );
}
