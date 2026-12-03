"use client";
import * as React from "react";
import { Command } from "cmdk";
import { Check, ChevronDown, Plus } from "lucide-react";
import { cn } from "./cn";
import { useField } from "./field";
import { inputStyles } from "./styles";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export type ComboOption = { value: string; label: string; hint?: string; group?: string };

/**
 * The list panel, on its own so it can be rendered statically (gallery, tests) or inside the popover.
 * cmdk gives role=listbox/option, arrow keys, Enter, type-to-filter and aria-activedescendant.
 */
export function ComboboxPanel({
  options,
  value,
  onSelect,
  onAddNew,
  addNewLabel = "Add new",
  placeholder = "Search",
  emptyText = "No matches",
  search,
  onSearchChange,
  label,
}: {
  options: ComboOption[];
  value: string | null;
  onSelect: (value: string) => void;
  onAddNew?: (typed: string) => void;
  addNewLabel?: string;
  placeholder?: string;
  emptyText?: string;
  search?: string;
  onSearchChange?: (s: string) => void;
  label: string;
}) {
  const [q, setQ] = React.useState("");
  const query = search ?? q;
  const groups = Array.from(new Set(options.map((o) => o.group ?? "")));
  return (
    <Command label={label} className="flex max-h-80 w-full flex-col text-sm">
      <Command.Input
        value={query}
        onValueChange={onSearchChange ?? setQ}
        placeholder={placeholder}
        className={cn(inputStyles, "h-control-sm mb-1")}
      />
      <Command.List className="overflow-y-auto">
        {onAddNew && (
          <Command.Item
            value={`__add__ ${query}`}
            onSelect={() => onAddNew(query)}
            className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 font-semibold text-accent data-[selected=true]:bg-accent-subtle"
          >
            <Plus aria-hidden className="size-4" />
            {query ? `${addNewLabel}: “${query}”` : addNewLabel}
          </Command.Item>
        )}
        <Command.Empty className="px-2 py-3 text-muted">{emptyText}</Command.Empty>
        {groups.map((g) => (
          <Command.Group
            key={g}
            heading={g || undefined}
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted"
          >
            {options
              .filter((o) => (o.group ?? "") === g)
              .map((o) => (
                <Command.Item
                  key={o.value}
                  value={`${o.label} ${o.hint ?? ""} ${o.value}`}
                  onSelect={() => onSelect(o.value)}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-sm px-2 py-1.5 data-[selected=true]:bg-surface-sunken"
                >
                  <span className="flex items-center gap-2">
                    <Check aria-hidden className={cn("size-4 text-accent", value === o.value ? "opacity-100" : "opacity-0")} />
                    {o.label}
                  </span>
                  {o.hint && <span className="text-xs text-muted">{o.hint}</span>}
                </Command.Item>
              ))}
          </Command.Group>
        ))}
      </Command.List>
    </Command>
  );
}

/** Select-with-search for long lists (customers, accounts, items) with optional inline "Add new". */
export function Combobox({
  options,
  value,
  onChange,
  placeholder = "Select",
  label,
  disabled,
  ...panel
}: Omit<React.ComponentProps<typeof ComboboxPanel>, "onSelect" | "value" | "label"> & {
  value: string | null;
  onChange: (v: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  // when "Add new" opens a dialog, don't send focus back to the trigger as the popover closes
  const handingOff = React.useRef(false);
  const f = useField();
  const current = options.find((o) => o.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={f?.id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={f ? undefined : label}
        aria-describedby={f?.describedBy}
        aria-invalid={f?.invalid || undefined}
        disabled={disabled}
        className={cn(inputStyles, "flex h-control-md items-center justify-between text-left disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-muted")}
      >
        <span className={cn("truncate", !current && "text-muted")}>{current?.label ?? placeholder}</span>
        <ChevronDown aria-hidden className="size-4 text-muted" />
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-64 p-1"
        onCloseAutoFocus={(e) => { if (handingOff.current) { e.preventDefault(); handingOff.current = false; } }}
      >
        <ComboboxPanel
          label={label}
          options={options}
          value={value}
          onSelect={(v) => {
            onChange(v);
            setOpen(false);
          }}
          {...panel}
          onAddNew={panel.onAddNew && ((t) => { handingOff.current = true; setOpen(false); panel.onAddNew!(t); })}
        />
      </PopoverContent>
    </Popover>
  );
}


