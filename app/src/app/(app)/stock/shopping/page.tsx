import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { listLocations } from "@/lib/services/locations";
import { shoppingList } from "@/lib/services/stock";
import { EmptyState, buttonStyles, cn } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ShoppingList } from "./shopping-list";

export const metadata: Metadata = { title: "Shopping list" };
type SP = Promise<{ at?: string; all?: string }>;

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company }, sp] = await Promise.all([appContext(), searchParams]);
  const locations = (await listLocations(db, company.id)).map((l) => ({ id: l.id, name: l.name }));
  const at = locations.some((l) => l.id === sp.at) ? sp.at! : null;
  const all = sp.all === "1";
  const rows = await shoppingList(db, company.id, { locationId: at, all });
  const href = (p: { at?: string | null; all?: boolean }) => {
    const q = new URLSearchParams();
    const a = p.at === undefined ? at : p.at;
    if (a) q.set("at", a);
    if (p.all ?? all) q.set("all", "1");
    return `/stock/shopping${q.size ? `?${q}` : ""}`;
  };
  const tab = (label: string, target: string | null) => (
    <Link key={target ?? "all"} href={href({ at: target })} aria-current={at === target ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", at === target ? "bg-surface-sunken font-semibold" : "text-muted hover:text-fg")}>{label}</Link>
  );
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {locations.length > 1 && <nav aria-label="Which shop" className="flex flex-wrap gap-1">{tab("All shops", null)}{locations.map((l) => tab(l.name, l.id))}</nav>}
      {rows.length === 0 ? (
        <EmptyState icon={<ShoppingCart />} title={all ? "No stock items yet" : "Nothing is running low"}
          body={all ? "Add what you keep in Stock first." : "Items show up here when they reach their running-low level. Set that level, where you buy it and how many to have on each item."}
          action={!all ? <Link href={href({ all: true })} className={buttonStyles({ variant: "secondary" })}>List everything anyway</Link> : undefined} />
      ) : (
        <ShoppingList key={`${at}-${all}`} rows={rows} locations={locations} at={at} canWrite={can(company.role, "write")}
          title={`${company.name} shopping list${at ? ` · ${locations.find((l) => l.id === at)?.name}` : ""}`} />
      )}
      <Link href={href({ all: !all })} className="self-start text-sm text-accent underline underline-offset-2">{all ? "Only what’s running low" : "Show every item, not just what’s low"}</Link>
    </div>
  );
}

export default function ShoppingPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Shopping list" description="What’s running low, grouped by where you buy it" />
      <PageBody><Suspense fallback={<TableSkeleton />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
