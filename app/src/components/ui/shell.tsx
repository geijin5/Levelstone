import * as React from "react";
import { cn, focusRing } from "./cn";

/** App top bar (all web screens). Holds: company name, search, + New, help, notifications, settings, profile. */
export function TopBar({ left, center, right }: { left: React.ReactNode; center?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-(--ds-z-nav) flex h-topbar items-center gap-4 border-b border-border bg-bg px-4">
      <div className="flex items-center gap-3">{left}</div>
      <div className="flex flex-1 justify-center">{center}</div>
      <div className="flex items-center gap-1">{right}</div>
    </header>
  );
}

/** Left nav. Collapsed = icons only, labels move to aria-label + tooltip. */
export function Sidebar({ collapsed, children, label = "Main" }: { collapsed?: boolean; children: React.ReactNode; label?: string }) {
  return (
    <nav aria-label={label} data-collapsed={collapsed || undefined} className={cn("group/nav flex h-full flex-col gap-0.5 overflow-y-auto overscroll-contain border-r border-border bg-nav-bg p-2", collapsed ? "w-sidebar-collapsed" : "w-sidebar")}>
      {children}
    </nav>
  );
}

export function SidebarItem({ href, icon, label, active, badge }: { href: string; icon: React.ReactNode; label: string; active?: boolean; badge?: number }) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-control-md items-center gap-3 rounded-md px-3 text-sm text-fg hover:bg-surface-sunken",
        "aria-[current=page]:bg-nav-active aria-[current=page]:font-semibold aria-[current=page]:text-accent",
        "group-data-[collapsed]/nav:justify-center group-data-[collapsed]/nav:px-0",
        focusRing,
      )}
    >
      <span aria-hidden className="[&>svg]:size-4">{icon}</span>
      <span className="group-data-[collapsed]/nav:sr-only">{label}</span>
      {badge != null && badge > 0 && (
        <span className="num ml-auto rounded-pill bg-accent px-1.5 text-xs text-on-accent group-data-[collapsed]/nav:hidden">{badge}</span>
      )}
    </a>
  );
}

export function SidebarGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 flex flex-col gap-0.5" role="group" aria-label={label}>
      <span className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted uppercase group-data-[collapsed]/nav:sr-only">{label}</span>
      {children}
    </div>
  );
}

/**
 * Full-screen transaction form (S21, S23-S26, S30, S32-S37): header with type, number and the
 * big balance; scrolling body; sticky footer action bar. Banners (voided, closed period) sit under the header.
 */
export function FormShell({
  title,
  meta,
  balance,
  banner,
  footerLeft,
  footerRight,
  children,
}: {
  title: string;
  meta?: React.ReactNode;
  balance?: React.ReactNode;
  banner?: React.ReactNode;
  footerLeft?: React.ReactNode;
  footerRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col bg-surface">
      <header className="flex h-form-header shrink-0 items-center justify-between gap-4 border-b border-border bg-bg px-6">
        <div className="flex items-baseline gap-3">
          <h1 className="text-lg">{title}</h1>
          {meta && <span className="text-sm text-muted">{meta}</span>}
        </div>
        {balance && <div className="text-right">{balance}</div>}
      </header>
      {banner && <div className="px-6 pt-4">{banner}</div>}
      {/* not <main>: the app shell already has the page's one main landmark */}
      <div className="flex-1 px-6 py-5">{children}</div>
      {/* pinned to the bottom of the screen so Save is always in reach, however long the form */}
      <footer className="sticky bottom-0 z-(--ds-z-nav) flex h-form-footer shrink-0 items-center justify-between gap-3 border-t border-border bg-bg px-6">
        <div className="flex items-center gap-2">{footerLeft}</div>
        <div className="flex items-center gap-2">{footerRight}</div>
      </footer>
    </div>
  );
}

/** Settings section (S43): read view with Edit, edit view with Save/Cancel. Only one open at a time (the page owns that). */
export function SettingsSection({
  title,
  editing,
  onEdit,
  read,
  edit,
  className,
}: {
  title: string;
  editing: boolean;
  onEdit: () => void;
  read: React.ReactNode;
  edit: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 border-b border-border py-5 md:grid-cols-[200px_1fr_auto]", className)}>
      <h2 className="text-sm font-semibold text-fg">{title}</h2>
      <div className="col-span-2 min-w-0 text-sm md:col-span-1 md:row-start-1 md:col-start-2">{editing ? edit : read}</div>
      {!editing && (
        <button type="button" onClick={onEdit} className={cn("col-start-2 row-start-1 self-start justify-self-end rounded-sm text-sm font-semibold text-accent hover:underline md:col-start-3", focusRing)} aria-label={`Edit ${title}`}>
          Edit
        </button>
      )}
    </section>
  );
}
