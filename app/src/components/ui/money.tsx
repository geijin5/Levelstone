"use client";
import * as React from "react";
import { cn } from "./cn";
import { useField } from "./field";
import { inputStyles } from "./styles";
import { evalAmount, formatMoney, parseMoney } from "./format";

/** read-only amount. Tabular numerals; negatives in parentheses; optional tone. */
export function Amount({
  cents,
  currency,
  tone = "default",
  className,
}: {
  cents: number | bigint;
  currency?: string;
  tone?: "default" | "muted" | "danger" | "success";
  className?: string;
}) {
  const tones = { default: "text-fg", muted: "text-muted", danger: "text-danger", success: "text-success" };
  return <span className={cn("num whitespace-nowrap", tones[tone], className)}>{formatMoney(cents, { currency })}</span>;
}

/**
 * Money input. Value is integer cents (or null). Right-aligned, tabular, formats on blur,
 * shows raw digits while focused. Never uses type=number (it eats commas and scrolls on wheel).
 */
export const MoneyInput = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "defaultValue"> & {
    value: number | null;
    onValueChange: (cents: number | null) => void;
    allowNegative?: boolean;
  }
>(({ value, onValueChange, allowNegative = false, className, onBlur, onFocus, ...props }, ref) => {
  const f = useField();
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = draft ?? (value == null ? "" : formatMoney(value, { showCurrency: false }));
  return (
    <input
      ref={ref}
      inputMode="decimal"
      autoComplete="off"
      className={cn(inputStyles, "num h-control-md text-right", className)}
      id={props.id ?? f?.id}
      aria-describedby={props["aria-describedby"] ?? f?.describedBy}
      aria-invalid={props["aria-invalid"] ?? (f?.invalid || undefined)}
      {...props}
      value={shown}
      onFocus={(e) => {
        setDraft(value == null ? "" : (value / 100).toFixed(2));
        onFocus?.(e);
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        // a sum ("12.50*3") counts as its result; it shows as the amount on leaving the field
        const sum = evalAmount(e.target.value);
        const cents = sum != null ? Math.round(sum * 100) : parseMoney(e.target.value);
        onValueChange(cents != null && !allowNegative ? Math.abs(cents) : cents);
      }}
      onBlur={(e) => {
        setDraft(null);
        onBlur?.(e);
      }}
    />
  );
});
MoneyInput.displayName = "MoneyInput";
