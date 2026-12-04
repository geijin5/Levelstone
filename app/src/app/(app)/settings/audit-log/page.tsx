import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { getBaseDb } from "@/lib/db/client";
import { auditLog, memberEmails } from "@/lib/services/accounting";
import { Amount, Banner, EmptyState, Field, Select, Button, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { txnHref } from "@/components/app/txn-view";

export const metadata: Metadata = { title: "Audit log" };
type SP = Promise<{ entity?: string; before?: string }>;

const ENTITIES: Record<string, string> = { transactions: "Transactions", accounts: "Accounts", contacts: "Customers and vendors", items: "Products and services", companies: "Company settings", company_members: "Team", attachments: "Attachments" };
const ACTION: Record<string, string> = { insert: "Added", update: "Changed", delete: "Deleted" };
const when = (ts: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" }).format(new Date(ts));

async function Log({ searchParams }: { searchParams: SP }) {
  const [{ db, company, user }, sp] = await Promise.all([appContext(), searchParams]);
  if (!can(company.role, "read_audit")) {
    return <Banner tone="info" title="Only admins and accountants can see the audit log">Ask an admin if you need to know who changed something.</Banner>;
  }
  const entity = sp.entity && sp.entity in ENTITIES ? sp.entity : undefined;
  const before = sp.before && !Number.isNaN(Date.parse(sp.before)) ? sp.before : undefined;
  const [rows, emails] = await Promise.all([auditLog(db, company.id, { entity, before, limit: 100 }), memberEmails(await getBaseDb(), company.id)]);
  const who = (id: string | null) => (!id ? "System" : id === user.id ? "You" : emails.get(id) ?? "A former member");
  const txnType = (r: (typeof rows)[number]) => (r.entity_type === "transactions" ? r.what.split(" ")[0].toLowerCase() : null);
  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-end gap-3" aria-label="Filter the audit log">
        <Field label="Show">
          <Select name="entity" defaultValue={entity ?? ""}>
            <option value="">Everything</option>
            {Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="secondary">Apply</Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title="Nothing here yet" body="Every change to your books is recorded here: who made it, when, and what changed." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table density="compact">
            <THead><tr><Th>When</Th><Th>Who</Th><Th>What happened</Th><Th className="max-md:hidden">Details</Th><Th numeric>Amount</Th></tr></THead>
            <TBody>
              {rows.map((r) => {
                const type = txnType(r);
                const link = r.entity_type === "transactions" && r.action !== "delete" && type ? txnHref(type === "journal" ? "journal_entry" : type, r.entity_id) : r.entity_type === "accounts" && r.action !== "delete" ? `/accounting/accounts/${r.entity_id}/register` : null;
                return (
                  <Tr key={r.id}>
                    <Td className="num whitespace-nowrap">{when(r.created_at, company.timezone)}</Td>
                    <Td className="max-w-48 truncate">{who(r.user_id)}</Td>
                    <Td>
                      {ACTION[r.action] ?? r.action} {link ? <Link href={link} className="text-accent underline underline-offset-2">{r.what}</Link> : r.what}
                      {r.closing_override && <span className="ml-2 rounded-pill bg-warning-subtle px-2 text-xs">closed period, with password</span>}
                    </Td>
                    <Td className="max-w-72 truncate text-muted max-md:hidden">{r.changes.length ? `Changed ${r.changes.slice(0, 5).join(", ")}${r.changes.length > 5 ? "…" : ""}` : ""}</Td>
                    <Td numeric>{r.amount_cents != null ? <Amount cents={r.amount_cents} /> : ""}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
      {rows.length === 100 && (
        <Link href={`/settings/audit-log?${new URLSearchParams({ ...(entity ? { entity } : {}), before: rows[rows.length - 1].created_at })}`} className="self-start text-sm text-accent hover:underline">Older changes</Link>
      )}
    </div>
  );
}

export default function AuditLogPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Audit log" description="Every change to your books, newest first." />
      <PageBody><Suspense fallback={<TableSkeleton rows={12} />}><Log searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
