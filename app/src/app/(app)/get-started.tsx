import Link from "next/link";
import { Check } from "lucide-react";
import { Card, buttonStyles, cn } from "@/components/ui";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { squareConfigured } from "@/lib/banking/square";
import { getStarted, type StartKey } from "@/lib/services/get-started";
import { HideGetStarted } from "./get-started-hide";

type Go = { label: string; href: string };
const STEPS: Record<StartKey, { title: string; body: string; go: Go }> = {
  accounts: {
    title: "Add your bank and card accounts",
    body: "One for each real account, with its balance from the day before your first transaction.",
    go: { label: "Add an account", href: "/accounting/accounts/new" },
  },
  lines: {
    title: "Bring in your transactions",
    body: "Download a statement from your bank’s website (CSV, OFX, QFX or QBO) and upload it. Nothing reaches your books until you’ve reviewed it.",
    go: { label: "Upload a statement", href: "/banking/upload" },
  },
  review: {
    title: "Review what came in",
    body: "Choose a category for each line, or match it to something you’ve already entered. Rules can do the repeat ones for you.",
    go: { label: "Review lines", href: "/banking" },
  },
  sale: {
    title: "Make your first invoice",
    body: "Add the customer and what you did for them, then send it or download the PDF.",
    go: { label: "Create an invoice", href: "/sales/invoices/new" },
  },
};

/** new books: what to do first, ticked off as it happens, gone when it's all done or hidden */
export async function GetStartedCard() {
  const { db, company } = await appContext();
  if (!can(company.role, "write")) return null;
  const start = await getStarted(db, company.id);
  if (!start || start.hidden) return null;
  const next = start.steps.find((s) => !s.done)?.key;
  const admin = can(company.role, "manage_company");
  const also: Go[] = [
    { label: "Import customers, vendors or products", href: "/settings/import" },
    ...(admin ? [{ label: "Add your logo", href: "/settings" }, { label: "Invite your team or accountant", href: "/settings/users" }, { label: "Take card payments", href: "/settings/payments" }] : []),
  ];
  return (
    <Card title={`Get your books ready: ${start.done} of ${start.total} done`} className="mb-6" action={admin ? <HideGetStarted /> : undefined}>
      <ol className="flex flex-col divide-y divide-border" aria-label="Steps to get your books ready">
        {start.steps.map(({ key, done }, i) => {
          const s = STEPS[key];
          return (
            <li key={key} className="flex items-start gap-3 py-4 first:pt-1">
              <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-pill text-sm font-semibold", done ? "bg-success-subtle text-success" : "bg-accent-subtle text-accent")}>
                {done ? <Check className="size-4" /> : i + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div className="min-w-0">
                  <h3 className={cn("text-sm font-semibold", done && "text-muted")}>{s.title}{done && <span className="sr-only"> (done)</span>}</h3>
                  {!done && <p className="mt-0.5 max-w-prose text-sm text-muted">{s.body}</p>}
                </div>
                {!done && (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Link href={s.go.href} className={buttonStyles({ size: "sm", variant: key === next ? "primary" : "secondary" })}>{s.go.label}</Link>
                    {key === "lines" && squareConfigured() && <Link href="/banking/connections" className={buttonStyles({ size: "sm", variant: "secondary" })}>Connect Square</Link>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-2 border-t border-border pt-4 text-sm">
        <span className="text-muted">When you’re ready:</span>
        {also.map((a) => <Link key={a.href} href={a.href} className="text-accent hover:underline">{a.label}</Link>)}
      </p>
    </Card>
  );
}
