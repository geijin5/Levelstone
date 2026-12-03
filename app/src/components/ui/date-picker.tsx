"use client";
import * as React from "react";
import { DayPicker } from "react-day-picker";
import { CalendarDays } from "lucide-react";
import { cn, focusRing } from "./cn";
import { useField } from "./field";
import { inputStyles } from "./styles";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover";
import { formatDate, fromISO, parseDate, toISO, type ISODate } from "./format";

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
