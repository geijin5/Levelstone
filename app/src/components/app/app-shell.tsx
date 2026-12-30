"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, BookOpen, Gift, GraduationCap, Boxes, CalendarCheck, CalendarDays, Star, CheckSquare, ClipboardCheck, FileText, HandHeart, Home, Landmark, ListTree, Menu, Package, Percent, Plus, Receipt, Search, Settings, Truck, Users, X } from "lucide-react";
import { Button, CreateMenuPanel, IconButton, Input, Popover, PopoverContent, PopoverTrigger, Sidebar, SidebarGroup, cn, focusRing } from "@/components/ui";
import { CREATE_MENU, NAV, STAFF_NAV } from "@/lib/screens";
import { IN_BETA } from "@/lib/brand";

const ICONS: Record<string, React.ReactNode> = {
  home: <Home />, bank: <Landmark />, receipt: <Receipt />, users: <Users />, file: <FileText />,
  chart: <BarChart3 />, list: <ListTree />, check: <CheckSquare />, percent: <Percent />, close: <CalendarCheck />, package: <Package />, boxes: <Boxes />, clipboard: <ClipboardCheck />, calendar: <CalendarDays />, star: <Star />, truck: <Truck />, gift: <Gift />, heart: <HandHeart />, book: <BookOpen />, school: <GraduationCap />,
};

type NavGroups = typeof NAV;
/** whether the person signed in is shop staff: a promise from the layout, read under <Suspense> */
const StaffContext = React.createContext<Promise<boolean>>(Promise.resolve(false));
function useStaff() { return React.use(React.useContext(StaffContext)); }

/** shown only to people who aren't shop staff; until the role is known, shown (as before) */
export function NotStaff({ children }: { children: React.ReactNode }) {
  return <React.Suspense fallback={children}><NotStaffInner>{children}</NotStaffInner></React.Suspense>;
}
function NotStaffInner({ children }: { children: React.ReactNode }) {
  return useStaff() ? null : <>{children}</>;
}

/** longest nav href that prefixes the current path is the active one */
function activeHrefFor(pathname: string, nav: NavGroups) {
  const hrefs = nav.flatMap((g) => g.items.map((i) => i.href));
  return hrefs
    .filter((h) => (h === "/" ? pathname === "/" : pathname === h || pathname.startsWith(h + "/")))
    .sort((a, b) => b.length - a.length)[0];
}

/** reads the URL, so it lives under <Suspense> (Cache Components); the fallback is the same nav without a highlight */
function ActiveNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const nav = useStaff() ? STAFF_NAV : NAV;
  return <NavLinks onNavigate={onNavigate} nav={nav} active={activeHrefFor(usePathname() ?? "/", nav)} />;
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <React.Suspense fallback={<NavLinks onNavigate={onNavigate} />}>
      <ActiveNavLinks onNavigate={onNavigate} />
    </React.Suspense>
  );
}

function CloseOnNavigate({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  React.useEffect(() => { onNavigate(); }, [pathname, onNavigate]);
  return null;
}

function NavLinks({ onNavigate, active, nav = NAV }: { onNavigate?: () => void; active?: string; nav?: NavGroups }) {
  return (
    <>
      {nav.map((g, gi) => {
        const items = g.items.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            onClick={onNavigate}
            aria-current={active === i.href ? "page" : undefined}
            className={cn(
              "flex h-control-md items-center gap-3 rounded-md px-3 text-sm text-fg hover:bg-surface-sunken",
              "aria-[current=page]:bg-nav-active aria-[current=page]:font-semibold aria-[current=page]:text-accent",
              focusRing,
            )}
          >
            <span aria-hidden className="[&>svg]:size-4">{ICONS[i.icon]}</span>
            {i.label}
          </Link>
        ));
        return g.label ? <SidebarGroup key={gi} label={g.label}>{items}</SidebarGroup> : <React.Fragment key={gi}>{items}</React.Fragment>;
      })}
    </>
  );
}

export function AppShell({ company, account, staff, children }: { company: React.ReactNode; account?: React.ReactNode; staff?: Promise<boolean>; children: React.ReactNode }) {
  return <StaffContext.Provider value={staff ?? Promise.resolve(false)}><Shell company={company} account={account}>{children}</Shell></StaffContext.Provider>;
}

function Shell({ company, account, children }: { company: React.ReactNode; account?: React.ReactNode; children: React.ReactNode }) {
  const [drawer, setDrawer] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const closeAll = React.useCallback(() => { setDrawer(false); setCreateOpen(false); }, []);

  return (
    <div className="flex min-h-dvh flex-col">
      <React.Suspense fallback={null}><CloseOnNavigate onNavigate={closeAll} /></React.Suspense>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-(--ds-z-toast) focus:rounded-md focus:bg-bg focus:p-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-(--ds-z-nav) flex h-topbar print:hidden items-center gap-3 border-b border-border bg-bg px-3 lg:px-4">
        <IconButton className="lg:hidden" label="Open navigation" icon={<Menu />} onClick={() => setDrawer(true)} aria-expanded={drawer} />
        <div className="min-w-0 truncate text-sm font-semibold">{company}</div>
        {IN_BETA && <span className="shrink-0 rounded-pill bg-accent-subtle px-2 text-xs font-semibold text-accent">Beta</span>}
        <NotStaff>
        <Popover open={createOpen} onOpenChange={setCreateOpen}>
          <PopoverTrigger asChild>
            <Button size="sm"><Plus aria-hidden className="size-4" />New</Button>
          </PopoverTrigger>
          <PopoverContent collisionPadding={8} className="max-h-[min(80dvh,var(--radix-popover-content-available-height))] overflow-auto border-0 p-0 shadow-none">
            <CreateMenuPanel columns={CREATE_MENU} />
          </PopoverContent>
        </Popover>
        </NotStaff>
        <NotStaff>
        <form action="/search" role="search" className="mx-auto hidden w-full max-w-md md:block">
          <label htmlFor="global-search" className="sr-only">Search</label>
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted" />
            <Input id="global-search" name="q" placeholder="Search transactions, contacts, amounts" className="pl-9" />
          </div>
        </form>
        </NotStaff>
        <div className="ml-auto flex items-center gap-1">
          <NotStaff>
          <IconButton className="md:hidden" label="Search" icon={<Search />} onClick={() => (window.location.href = "/search")} />
          <Link href="/settings" aria-label="Settings" title="Settings" className={cn("grid size-control-md place-items-center rounded-md text-fg hover:bg-surface-sunken", focusRing)}>
            <Settings aria-hidden className="size-4" />
          </Link>
          </NotStaff>
          {account}
        </div>
      </header>

      <div className="flex flex-1">
        <div className="sticky top-topbar hidden h-[calc(100dvh-var(--ds-size-topbar))] lg:block print:hidden">
          <Sidebar><Nav /></Sidebar>
        </div>
        {drawer && (
          <div className="fixed inset-0 z-(--ds-z-modal) lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-overlay" onClick={() => setDrawer(false)} />
            <div className="relative h-full w-sidebar bg-nav-bg shadow-overlay">
              <div className="flex h-topbar items-center justify-end px-2">
                <IconButton label="Close navigation" icon={<X />} onClick={() => setDrawer(false)} autoFocus />
              </div>
              <Sidebar><Nav onNavigate={() => setDrawer(false)} /></Sidebar>
            </div>
          </div>
        )}
        <main id="main" className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
