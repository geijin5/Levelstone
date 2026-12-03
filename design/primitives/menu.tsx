"use client";
import * as React from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { cn } from "./cn";
import { popoverPanelStyles } from "./popover";

/** Radix dropdown menu: role=menu, arrow keys, typeahead, Esc returns focus to the trigger. */
export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;

export const menuItemStyles =
  "flex h-8 cursor-pointer select-none items-center gap-2 rounded-sm px-2 text-sm text-fg outline-none data-[highlighted]:bg-surface-sunken data-[disabled]:cursor-not-allowed data-[disabled]:text-disabled";

export const DropdownMenuContent = React.forwardRef<
  React.ElementRef<typeof Menu.Content>,
  React.ComponentPropsWithoutRef<typeof Menu.Content>
>(({ className, sideOffset = 4, align = "end", ...p }, ref) => (
  <Menu.Portal>
    <Menu.Content ref={ref} sideOffset={sideOffset} align={align} className={cn(popoverPanelStyles, "min-w-48 p-1", className)} {...p} />
  </Menu.Portal>
));
DropdownMenuContent.displayName = "DropdownMenuContent";

export const DropdownMenuItem = React.forwardRef<
  React.ElementRef<typeof Menu.Item>,
  React.ComponentPropsWithoutRef<typeof Menu.Item> & { destructive?: boolean }
>(({ className, destructive, ...p }, ref) => (
  <Menu.Item ref={ref} className={cn(menuItemStyles, destructive && "text-danger", className)} {...p} />
));
DropdownMenuItem.displayName = "DropdownMenuItem";

export const DropdownMenuSeparator = () => <Menu.Separator className="my-1 h-px bg-border" />;
export const DropdownMenuLabel = ({ children }: { children: React.ReactNode }) => (
  <Menu.Label className="px-2 pt-2 pb-1 text-xs text-muted">{children}</Menu.Label>
);

/**
 * "+ New" create menu (S03): columns of links. A grid of real links in a popover (not role=menu),
 * because it is navigation with headings, and screen readers handle grouped links better than a 20-item menu.
 */
export function CreateMenuPanel({ columns }: { columns: { heading: string; items: { label: string; href: string }[] }[] }) {
  return (
    <nav aria-label="Create new" className={cn(popoverPanelStyles, "grid gap-6 p-5")} style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(140px, 1fr))` }}>
      {columns.map((c) => (
        <section key={c.heading} aria-labelledby={`cm-${c.heading}`}>
          <h3 id={`cm-${c.heading}`} className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{c.heading}</h3>
          <ul className="flex flex-col gap-0.5">
            {c.items.map((i) => (
              <li key={i.href}>
                <a href={i.href} className="block rounded-sm px-2 py-1 text-sm text-fg hover:bg-surface-sunken focus-visible:bg-surface-sunken focus-visible:outline-none">
                  {i.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
