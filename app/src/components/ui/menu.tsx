"use client";
import * as React from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { cn } from "./cn";
import { menuItemStyles, popoverPanelStyles } from "./styles";

/** Radix dropdown menu: role=menu, arrow keys, typeahead, Esc returns focus to the trigger. */
export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;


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
 * "+ New" create menu (S03): columns of links; on a phone, the groups stack and fill the screen's width. A grid of real links in a popover (not role=menu),
 * because it is navigation with headings, and screen readers handle grouped links better than a 20-item menu.
 */
export function CreateMenuPanel({ columns }: { columns: { heading: string; items: { label: string; href: string }[] }[] }) {
  return (
    <nav aria-label="Create new" className={cn(popoverPanelStyles, "grid gap-4 p-4 max-md:w-[calc(100vw-1rem)] md:grid-cols-[repeat(var(--cols),minmax(140px,1fr))] md:gap-6 md:p-5")} style={{ "--cols": columns.length } as React.CSSProperties}>
      {columns.map((c) => (
        <section key={c.heading} aria-labelledby={`cm-${c.heading}`}>
          <h3 id={`cm-${c.heading}`} className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase md:mb-2">{c.heading}</h3>
          <ul className="grid grid-cols-2 gap-x-2 md:flex md:flex-col md:gap-0.5">
            {c.items.map((i) => (
              <li key={i.href}>
                <a href={i.href} className="flex items-center rounded-sm px-2 py-1 text-sm max-md:min-h-11 text-fg hover:bg-surface-sunken focus-visible:bg-surface-sunken focus-visible:outline-none">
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
