import type { Metadata } from "next";
import { isUuid } from "@/lib/util/periods";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { listAccounts, listContacts, listItems, listTerms } from "@/lib/services/lists";
import { formatMoney } from "@/components/ui";
import { InvoiceForm } from "./invoice-form";

export const metadata: Metadata = { title: "New invoice" };

type SP = Promise<{ customer?: string; saved?: string }>;

async function Loaded({ searchParams }: { searchParams: SP }) {
  const { db, company, today } = await appContext();
  const sp = await searchParams;
  const [customers, items, terms, accounts] = await Promise.all([
    listContacts(db, company.id, { kind: "customer", today }),
    listItems(db, company.id),
    listTerms(db, company.id),
    listAccounts(db, company.id),
  ]);
  // the usual income accounts first; built-in ones (discounts, uncategorized) last
  const incomeAccounts = accounts
    .filter((a) => a.account_type === "income" || a.account_type === "other_income")
    .sort((a, b) => Number(!!a.system_role) - Number(!!b.system_role));
  const savedNo = isUuid(sp.saved)
    ? (await db.query<{ doc_number: string }>(`select doc_number from transactions where id = $1 and company_id = $2`, [sp.saved, company.id])).rows[0]?.doc_number
    : null;
  return (
    <InvoiceForm
      key={isUuid(sp.saved) ? sp.saved : "new"}
      customers={customers.map((c) => ({ value: c.id, label: c.display_name, hint: c.open_cents ? `owes ${formatMoney(c.open_cents)}` : undefined }))}
      incomeAccounts={incomeAccounts.map((a) => ({ id: a.id, name: a.name }))}
      items={items.map((i) => ({ id: i.id, name: i.name, description: i.sales_description, priceCents: i.unit_price_cents }))}
      terms={terms.map((t) => ({ id: t.id, name: t.name, dueDays: t.due_days, dayOfMonthDue: t.day_of_month_due }))}
      today={today}
      defaultTermsId={terms.find((t) => t.name === "Net 30")?.id ?? null}
      presetCustomerId={customers.some((c) => c.id === sp.customer) ? sp.customer! : null}
      savedNotice={savedNo ? `Invoice ${savedNo} saved. Here's a fresh one.` : null}
    />
  );
}

export default function NewInvoicePage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}>
      <Loaded searchParams={searchParams} />
    </Suspense>
  );
}
