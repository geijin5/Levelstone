"use client";
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronDown, Loader2 } from "lucide-react";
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

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonStyles> {
  asChild?: boolean;
  /** shows a spinner, sets aria-busy, keeps the label for screen readers, blocks clicks */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonStyles({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...(!asChild && { type: props.type ?? "button" })}
        {...props}
      >
        {loading ? (
          <>
            <Loader2 aria-hidden className="size-4 animate-spin" />
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";

/** icon-only button: label is required, becomes aria-label */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, "size" | "children"> & { label: string; icon: React.ReactNode }
>(({ label, icon, variant = "ghost", ...props }, ref) => (
  <Button ref={ref} size="icon" variant={variant} aria-label={label} title={label} {...props}>
    <span aria-hidden className="[&>svg]:size-4">{icon}</span>
  </Button>
));
IconButton.displayName = "IconButton";

/** "Save and send ▾": main action + a menu trigger. Pass the menu (a DropdownMenu) as `menu`. */
export function SplitButton({
  children,
  onClick,
  loading,
  menu,
  menuLabel = "More save options",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  loading?: boolean;
  menu: (trigger: React.ReactElement) => React.ReactNode;
  menuLabel?: string;
}) {
  return (
    <div className="inline-flex" role="group">
      <Button onClick={onClick} loading={loading} className="rounded-r-none">
        {children}
      </Button>
      {menu(
        <Button aria-label={menuLabel} disabled={loading} className="rounded-l-none border-l border-on-accent/30 px-2">
          <ChevronDown aria-hidden className="size-4" />
        </Button>,
      )}
    </div>
  );
}
