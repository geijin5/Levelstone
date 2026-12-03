import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { isUuid } from "@/lib/util/periods";
import { ACCOUNT_TYPE_LABEL, listAccounts, listContacts } from "@/lib/services/lists";
import { JournalForm } from "./journal-form";

export const metadata: Metadata = { title: "Journal entry" };
type SP = Promise<{ saved?: string }>;

async function Loaded({ searchParams }: { searchParams: SP }) {
  const [{ db, company, today }, sp] = await Promise.all([appContext(), searchParams]);
  const [accounts, customers, vendors] = await Promise.all([
    listAccounts(db, company.id),
    listContacts(db, company.id, { kind: "customer", today }),
    listContacts(db, company.id, { kind: "vendor", today }),
  ]);
  const savedNo = isUuid(sp.saved)
    ? (await db.query<{ doc_number: string }>(`select doc_number from transactions where id = $1 and company_id = $2 and txn_type = 'journal_entry'`, [sp.saved, company.id])).rows[0]?.doc_number ?? null
    : null;
  return (
    <JournalForm
      key={isUuid(sp.saved) ? sp.saved : "new"}
      accounts={accounts.map((a) => ({ value: a.id, label: a.number ? `${a.number} ${a.name}` : a.name, hint: ACCOUNT_TYPE_LABEL[a.account_type] }))}
      contacts={[...customers.map((c) => ({ value: c.id, label: c.display_name, hint: "Customer" })), ...vendors.map((c) => ({ value: c.id, label: c.display_name, hint: "Vendor" }))]}
      today={today}
      savedNumber={savedNo}
    />
  );
}

export default function NewJournalEntryPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}>
      <Loaded searchParams={searchParams} />
    </Suspense>
  );
}
