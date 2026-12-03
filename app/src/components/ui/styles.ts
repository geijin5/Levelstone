/**
 * Class-name recipes shared by client primitives and server pages. No "use client" here, so a
 * server component can call buttonStyles() for a styled <Link>.
 */
import { cva } from "class-variance-authority";
import { cn, focusRing } from "./cn";

export const buttonStyles = cva(
  cn(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-sans text-sm font-semibold",
    "transition-colors duration-(--ds-motion-fast) select-none",
    "disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-progress",
    focusRing,
  ),
  {
    variants: {
      variant: {
        primary: "bg-accent text-on-accent hover:bg-accent-hover",
        secondary: "border border-border-strong bg-bg text-fg hover:bg-surface",
        ghost: "text-fg hover:bg-surface-sunken",
        link: "h-auto px-0 text-accent underline-offset-4 hover:underline",
        danger: "bg-danger text-on-danger hover:bg-danger-hover",
      },
      size: {
        sm: "h-control-sm px-3",
        md: "h-control-md px-4",
        lg: "h-control-lg px-5 text-base",
        icon: "size-control-md p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export const inputStyles = cn(
  "block w-full rounded-sm border border-border-input bg-bg px-3 font-sans text-sm text-fg",
  "placeholder:text-muted disabled:cursor-not-allowed disabled:bg-surface disabled:text-disabled",
  "aria-invalid:border-danger aria-invalid:ring-1 aria-invalid:ring-danger",
  "read-only:bg-surface",
  focusRing,
  "focus-visible:ring-offset-0 focus-visible:border-focus",
);

export const popoverPanelStyles =
  "z-(--ds-z-popover) rounded-md border border-border bg-bg text-fg shadow-pop outline-none";

export const menuItemStyles =
  "flex h-8 cursor-pointer select-none items-center gap-2 rounded-sm px-2 text-sm text-fg outline-none data-[highlighted]:bg-surface-sunken data-[disabled]:cursor-not-allowed data-[disabled]:text-disabled";
