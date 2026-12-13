import * as React from "react";
import { ChevronDown, ChevronRight, ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn, focusRing } from "./cn";

/**
 * Styled table parts. Sorting/selection/expansion state lives in TanStack Table in the screens;
 * these parts render it. Numbers: <Td numeric> right-aligns with tabular numerals.
 * stack: for tables you type in. On a phone each row becomes a small form instead of a strip to
 * scroll sideways: the caller places its cells on the grid, and data-label names a cell.
 */
const STACK = cn(
  "max-md:block max-md:[&>thead]:sr-only max-md:[&>tbody]:block max-md:[&>tfoot]:block",
  "max-md:[&_tr]:grid max-md:[&_tr]:items-center max-md:[&_tr]:gap-2 max-md:[&_tr]:p-3",
  "max-md:[&_td]:h-auto! max-md:[&_td]:w-auto max-md:[&_td]:min-w-0 max-md:[&_td]:p-0",
  "max-md:[&_td[data-label]]:before:mb-1 max-md:[&_td[data-label]]:before:block max-md:[&_td[data-label]]:before:text-xs max-md:[&_td[data-label]]:before:font-normal max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)]",
);
export function Table({ className, density = "default", stack, ...p }: React.TableHTMLAttributes<HTMLTableElement> & { density?: "default" | "compact"; stack?: boolean }) {
  return (
    <div className="relative w-full overflow-x-auto">
      <table data-density={density} className={cn("group/table w-full border-collapse text-sm", stack && STACK, className)} {...p} />
    </div>
  );
}
export const THead = ({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className={cn("bg-surface-sunken", className)} {...p} />
);
export const TBody = (p: React.HTMLAttributes<HTMLTableSectionElement>) => <tbody {...p} />;
export const TFoot = ({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <tfoot className={cn("border-t-2 border-border-strong font-semibold", className)} {...p} />
);

export function Tr({ selected, className, ...p }: React.HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }) {
  return (
    <tr
      aria-selected={selected}
      className={cn("border-b border-border hover:bg-surface aria-selected:bg-accent-subtle", className)}
      {...p}
    />
  );
}

export function Th({
  numeric,
  sort,
  onSort,
  className,
  children,
  ...p
}: React.ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; sort?: "asc" | "desc" | false; onSort?: () => void }) {
  const Icon = sort === "asc" ? ArrowUp : sort === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={sort === "asc" ? "ascending" : sort === "desc" ? "descending" : onSort ? "none" : undefined}
      className={cn(
        "h-9 px-3 text-left align-middle text-xs font-semibold tracking-wide text-muted uppercase",
        numeric && "text-right",
        className,
      )}
      {...p}
    >
      {onSort ? (
        <button type="button" onClick={onSort} className={cn("inline-flex items-center gap-1 rounded-sm uppercase hover:text-fg", numeric && "flex-row-reverse", focusRing)}>
          {children}
          <Icon aria-hidden className={cn("size-3", !sort && "opacity-40")} />
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function Td({ numeric, className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return (
    <td
      className={cn(
        "h-row px-3 align-middle text-fg group-data-[density=compact]/table:h-row-compact",
        numeric && "num text-right whitespace-nowrap",
        className,
      )}
      {...p}
    />
  );
}

/** expand/collapse control for an expandable row or a report group row */
export function RowToggle({ expanded, onToggle, label }: { expanded: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
      onClick={onToggle}
      className={cn("grid size-6 place-items-center rounded-sm text-muted hover:bg-surface-sunken", focusRing)}
    >
      {expanded ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
    </button>
  );
}

/** the bar that replaces the header when rows are selected */
export function BatchBar({ count, children, onClear }: { count: number; children: React.ReactNode; onClear: () => void }) {
  if (count === 0) return null;
  return (
    <div role="region" aria-label="Batch actions" className="flex items-center gap-3 rounded-md bg-accent-subtle px-3 py-2 text-sm">
      <span className="font-semibold text-accent" aria-live="polite">
        {count} selected
      </span>
      <div className="flex items-center gap-2">{children}</div>
      <button type="button" onClick={onClear} className={cn("ml-auto rounded-sm text-accent hover:underline", focusRing)}>
        Clear selection
      </button>
    </div>
  );
}
