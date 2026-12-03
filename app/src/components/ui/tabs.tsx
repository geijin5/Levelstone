"use client";
import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn, focusRing } from "./cn";

/** Radix tabs: arrow keys move between tabs, Home/End, role=tablist/tab/tabpanel wired. */
export const Tabs = TabsPrimitive.Root;
export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...p }, ref) => (
  <TabsPrimitive.List ref={ref} className={cn("flex gap-6 border-b border-border", className)} {...p} />
));
TabsList.displayName = "TabsList";

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> & { count?: number }
>(({ className, count, children, ...p }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "-mb-px inline-flex h-10 items-center gap-2 border-b-2 border-transparent text-sm font-semibold text-muted",
      "hover:text-fg data-[state=active]:border-accent data-[state=active]:text-fg",
      focusRing,
      "focus-visible:ring-offset-0",
      className,
    )}
    {...p}
  >
    {children}
    {count != null && <span className="num rounded-pill bg-surface-sunken px-1.5 text-xs text-muted">{count}</span>}
  </TabsPrimitive.Trigger>
));
TabsTrigger.displayName = "TabsTrigger";

export const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...p }, ref) => <TabsPrimitive.Content ref={ref} className={cn("pt-4 outline-none", className)} {...p} />);
TabsContent.displayName = "TabsContent";
