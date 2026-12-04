import type { Metadata } from "next";
import { Suspense } from "react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { ACCOUNT_TYPE_LABEL, listAccounts, listContacts } from "@/lib/services/lists";
import { editLocks, getJournalLines, lockList } from "@/lib/services/accounting";
import { getTransaction } from "@/lib/services/transactions";
import { Missing, NoAccess } from "@/components/app/missing";
import { JournalForm } from "../../new/journal-form";

export const metadata: Metadata = { title: "Edit journal entry" };

/** S35 in edit mode */
async function Loaded({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company, today }, { id }] = await Promise.all([appContext(), params]);
  const view = `/accounting/journal-entries/${id}`;
  const back = { href: "/accounting/accounts", label: "Chart of accounts" };
  if (!isUuid(id)) return <Missing what="journal entry" back={back} />;
  if (!can(company.role, "write")) return <NoAccess what="change journal entries" back={{ href: view, label: "Back" }} />;
  const t = await getTransaction(db, company.id, id, today);
  if (!t || t.txn_type !== "journal_entry") return <Missing what="journal entry" back={back} />;
  if (t.status === "voided") return <Missing what="journal entry" title="This is void" back={{ href: view, label: "Back" }} body="A void entry can't be changed. Enter a new one instead." />;

  const [accounts, customers, vendors, lines, locks, adjusting] = await Promise.all([
    listAccounts(db, company.id),
    listContacts(db, company.id, { kind: "customer", today }),
    listContacts(db, company.id, { kind: "vendor", today }),
    getJournalLines(db, company.id, id),
    editLocks(db, company.id, id),
    db.query<{ is_adjusting: boolean }>(`select is_adjusting from transactions where id = $1`, [id]).then((r) => r.rows[0]?.is_adjusting ?? false),
  ]);
  const contacts = [...customers.map((c) => ({ value: c.id, label: c.display_name, hint: "Customer" })), ...vendors.map((c) => ({ value: c.id, label: c.display_name, hint: "Vendor" }))];
  // a name made inactive since stays on its own line
  for (const l of lines) if (l.contact_id && !contacts.some((c) => c.value === l.contact_id)) contacts.push({ value: l.contact_id, label: l.contact ?? "Name", hint: "Inactive" });
  const reconciled = locks.some((l) => l.why === "reconciled");
  const lockedReason = locks.length
    ? `The lines on ${lockList(locks)} have to add up to what they do now${reconciled ? ", and the date stays" : ""}. You can change the other lines, names, descriptions and the memo.`
    : null;

  return (
    <JournalForm
      accounts={accounts.map((a) => ({ value: a.id, label: a.number ? `${a.number} ${a.name}` : a.name, hint: ACCOUNT_TYPE_LABEL[a.account_type] }))}
      contacts={contacts}
      today={today}
      savedNumber={null}
      initial={{
        id: t.id,
        version: t.version,
        txnDate: t.txn_date,
        docNumber: t.doc_number ?? "",
        memo: t.private_note ?? "",
        isAdjusting: adjusting,
        lines: lines.map((l) => ({ accountId: l.account_id, debit: l.side === "debit" ? Number(l.amount_cents) : null, credit: l.side === "credit" ? Number(l.amount_cents) : null, description: l.description ?? "", contactId: l.contact_id })),
        lockedReason,
        dateLocked: reconciled,
      }}
    />
  );
}

export default function EditJournalEntryPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<div aria-busy="true" className="h-[60dvh] animate-pulse bg-surface" />}><Loaded {...props} /></Suspense>;
}
