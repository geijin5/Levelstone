"use client";
import * as React from "react";
import { cn } from "./cn";
import { inputStyles, useField } from "./field";

/** cents (integer) → "$1,234.50"; negatives in accounting style "($1,234.50)" */
export function formatMoney(
  cents: number | bigint,
  { currency = "USD", locale = "en-US", accounting = true, showCurrency = true } = {},
) {
  const n = Number(cents) / 100;
  return new Intl.NumberFormat(locale, {
    style: showCurrency ? "currency" : "decimal",
    currency,
    currencySign: accounting ? "accounting" : "standard",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/** "1,234.5" / "$1234.50" / "(12.00)" / "-12" → cents, or null if not a number */
export function parseMoney(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const negative = /^\(.*\)$/.test(t) || t.startsWith("-");
  const digits = t.replace(/[^0-9.]/g, "");
  if (!/^\d*\.?\d*$/.test(digits) || digits === "" || digits === ".") return null;
  const [whole, frac = ""] = digits.split(".");
  const cents = Number(whole || "0") * 100 + Number((frac + "00").slice(0, 2));
  return negative ? -cents : cents;
}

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
        const cents = parseMoney(e.target.value);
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
