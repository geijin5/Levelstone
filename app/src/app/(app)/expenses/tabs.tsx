import Link from "next/link";
import { cn } from "@/components/ui/cn";

/** Expenses' sections: money-out transactions, the emailed-in inbox, vendors, purchase orders, jobs and the mileage log */
export function ExpensesTabs({ current }: { current: "expenses" | "inbox" | "vendors" | "purchase-orders" | "jobs" | "mileage" }) {
  const tab = (key: typeof current, href: string, label: string) => (
    <Link
      href={href}
      aria-current={current === key ? "page" : undefined}
      className={cn("border-b-2 px-1 pb-2 text-sm font-semibold", current === key ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg")}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Expenses sections" className="flex gap-6 overflow-x-auto border-b border-border">
      {tab("expenses", "/expenses", "Expenses")}
      {tab("inbox", "/expenses/inbox", "Inbox")}
      {tab("vendors", "/expenses/vendors", "Vendors")}
      {tab("purchase-orders", "/expenses/purchase-orders", "Purchase orders")}
      {tab("jobs", "/expenses/jobs", "Jobs")}
      {tab("mileage", "/expenses/mileage", "Mileage")}
    </nav>
  );
}
