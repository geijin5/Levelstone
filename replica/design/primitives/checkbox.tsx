"use client";
import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { cn, focusRing } from "./cn";

/** Radix checkbox: real role=checkbox, Space toggles, supports "indeterminate" (select-all in tables). */
export const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> & { label?: string; hideLabel?: boolean }
>(({ className, label, hideLabel, id, ...props }, ref) => {
  const autoId = React.useId();
  const cid = id ?? autoId;
  const box = (
    <CheckboxPrimitive.Root
      ref={ref}
      id={cid}
      className={cn(
        "peer grid size-4 shrink-0 place-items-center rounded-sm border border-border-input bg-bg",
        "data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-on-accent",
        "data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent data-[state=indeterminate]:text-on-accent",
        "disabled:cursor-not-allowed disabled:opacity-50",
        focusRing,
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator>
        {props.checked === "indeterminate" ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
  if (!label) return box;
  return (
    <span className="inline-flex items-center gap-2">
      {box}
      <label htmlFor={cid} className={cn("text-sm text-fg peer-disabled:text-disabled", hideLabel && "sr-only")}>
        {label}
      </label>
    </span>
  );
});
Checkbox.displayName = "Checkbox";
