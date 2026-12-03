"use client";
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { type VariantProps } from "class-variance-authority";
import { buttonStyles } from "./styles";
import { ChevronDown, Loader2 } from "lucide-react";
import { cn } from "./cn";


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
