"use client";
import * as React from "react";
import { DayPicker } from "react-day-picker";
import { CalendarDays } from "lucide-react";
import { cn, focusRing } from "./cn";
import { inputStyles, useField } from "./field";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover";

/**
 * Accounting dates are calendar days, not instants: the value is an ISO "YYYY-MM-DD" string,
 * never a Date or timestamp (architecture.md: "Accounting dates are `date`").
 */
export type ISODate = string;

const pad = (n: number) => String(n).padStart(2, "0");
export const toISO = (d: Date): ISODate => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromISO = (s: ISODate) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d); // local midnight, so the calendar shows the same day everywhere
};
export const formatDate = (s: ISODate | null) => {
  if (!s) return "";
  const [y, m, d] = s.split("-");
  return `${m}/${d}/${y}`;
};
/** accepts 1/5/2026, 01/05/26, 2026-01-05 */
export function parseDate(text: string): ISODate | null {
  const t = text.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  return null;
}
function valid(y: number, mo: number, d: number): ISODate | null {
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? toISO(dt) : null;
}

export const calendarClassNames = {
  root: "p-2 text-sm",
  months: "relative",
  month_caption: "flex h-control-sm items-center justify-center font-semibold",
  nav: "absolute inset-x-0 top-0 flex justify-between",
  button_previous: cn("grid size-control-sm place-items-center rounded-sm hover:bg-surface-sunken", focusRing),
  button_next: cn("grid size-control-sm place-items-center rounded-sm hover:bg-surface-sunken", focusRing),
  chevron: "size-4 fill-muted",
  weekdays: "text-xs text-muted",
  weekday: "size-9 font-medium",
  day: "size-9 p-0 text-center",
  day_button: cn("size-9 rounded-sm hover:bg-surface-sunken", focusRing),
  today: "font-bold text-accent",
  selected: "[&>button]:bg-accent [&>button]:text-on-accent [&>button]:hover:bg-accent-hover",
  outside: "text-disabled",
  disabled: "text-disabled opacity-50",
};

/** The calendar alone (gallery, report date range). */
export function Calendar(props: React.ComponentProps<typeof DayPicker>) {
  return <DayPicker showOutsideDays classNames={calendarClassNames} {...props} />;
}

/**
 * Typed date with a calendar button. Typing is the fast path (bookkeepers type dates);
 * the calendar is the fallback. Invalid text keeps the old value and marks the field invalid.
 */
export function DatePicker({
  value,
  onChange,
  placeholder = "MM/DD/YYYY",
  disabled,
}: {
  value: ISODate | null;
  onChange: (v: ISODate | null) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const f = useField();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<string | null>(null);
  const bad = draft != null && draft.trim() !== "" && parseDate(draft) == null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="relative">
          <input
            id={f?.id}
            aria-describedby={f?.describedBy}
            aria-invalid={f?.invalid || bad || undefined}
            disabled={disabled}
            placeholder={placeholder}
            className={cn(inputStyles, "num h-control-md pr-10")}
            value={draft ?? formatDate(value)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft == null) return;
              if (draft.trim() === "") onChange(null);
              else {
                const p = parseDate(draft);
                if (p) onChange(p);
              }
              setDraft(null);
            }}
          />
          <PopoverTrigger
            disabled={disabled}
            aria-label="Open calendar"
            className={cn("absolute top-1 right-1 grid size-7 place-items-center rounded-sm text-muted hover:bg-surface-sunken", focusRing)}
          >
            <CalendarDays aria-hidden className="size-4" />
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent className="p-0" align="end">
        <Calendar
          mode="single"
          selected={value ? fromISO(value) : undefined}
          defaultMonth={value ? fromISO(value) : undefined}
          onSelect={(d) => {
            onChange(d ? toISO(d) : null);
            setOpen(false);
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
