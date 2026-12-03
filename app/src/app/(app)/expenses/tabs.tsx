import Link from "next/link";
import { cn } from "@/components/ui/cn";

/** Expenses has two lists: every money-out transaction, and the vendors */
export function ExpensesTabs({ current }: { current: "expenses" | "vendors" }) {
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
    <nav aria-label="Expenses sections" className="flex gap-6 border-b border-border">
      {tab("expenses", "/expenses", "Expenses")}
      {tab("vendors", "/expenses/vendors", "Vendors")}
    </nav>
  );
}
