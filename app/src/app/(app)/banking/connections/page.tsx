import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { plaidConfigured } from "@/lib/banking/plaid";
import { listConnections, type ConnectionRow } from "@/lib/services/bank-connections";
import { Banner, Card, EmptyState, StatusPill, buttonStyles, formatDate, type Status } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ConnectBank, ConnectionActions, type BookAccount } from "./connect-bank";

export const metadata: Metadata = { title: "Bank connections" };

const STATUS: Record<ConnectionRow["status"], { pill: Status; label: string; help?: string }> = {
  ok: { pill: "reconciled", label: "Connected" },
  needs_reauth: { pill: "overdue", label: "Needs you to sign in", help: "Your bank wants you to sign in again before it shares new transactions. Nothing already brought in is lost." },
  error: { pill: "partial", label: "Couldn’t sync", help: "The last try to reach your bank didn’t work. Refreshing later usually fixes it; if not, sign in again." },
  disconnected: { pill: "voided", label: "Cut off at the bank", help: "Access was withdrawn at your bank, so no new transactions come in. Disconnect it here, then connect again if you want the feed back." },
};

/** S06: the banks this company's feeds come from */
async function Loaded() {
  const { db, company, today } = await appContext();
  const canWrite = can(company.role, "write");
  const canDisconnect = can(company.role, "manage_company");
  const connections = await listConnections(db, company.id);

  if (!plaidConfigured()) {
    return (
      <Banner tone="info" title="Bank connections aren’t switched on here yet">
        You can still bring transactions in by <Link href="/banking/upload" className="underline underline-offset-4">uploading a statement</Link> from your bank’s website.
      </Banner>
    );
  }

  // accounts that can take a feed: bank and card accounts with no connection yet
  const r = await db.query<BookAccount>(
    `select a.id, a.name, a.account_type as type from accounts a left join bank_accounts b on b.account_id = a.id
      where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card') and b.connection_id is null order by a.account_type, a.name`,
    [company.id],
  );
  const free = r.rows;

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <p className="text-sm text-muted">
        Connect your bank once and its transactions arrive in Banking on their own, usually within a day of clearing. You sign in to your bank in a window run by Plaid, which connects to banks for apps like this one: your bank password never reaches us, and nothing can move money.
      </p>
      {connections.length === 0 ? (
        <EmptyState icon={<Landmark />} title="No banks connected" body="Connect a bank account or credit card to stop downloading statements."
          action={canWrite ? <ConnectBank accounts={free} today={today} /> : undefined} />
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label="Connected banks">
            {connections.map((c) => {
              const s = STATUS[c.status];
              return (
                <li key={c.id}>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="wrap-anywhere text-base font-semibold">{c.institution_name}</h2>
                        <p className="text-sm text-muted">
                          {c.last_synced_at ? `Last checked ${formatDate(c.last_synced_at.slice(0, 10))}` : "Waiting for the first transactions"}
                        </p>
                      </div>
                      <StatusPill status={s.pill} label={s.label} />
                    </div>
                    {s.help && <p className="mt-3 text-sm">{s.help}</p>}
                    {c.accounts.length > 0 && (
                      <ul className="mt-3 flex flex-col gap-1 text-sm" aria-label={`Accounts from ${c.institution_name}`}>
                        {c.accounts.map((a) => (
                          <li key={a.account_id}>
                            <Link href={`/banking?account=${a.account_id}`} className="wrap-anywhere underline underline-offset-4">{a.name}</Link>
                            {a.mask && <span className="text-muted"> ··{a.mask}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-4">
                      <ConnectionActions id={c.id} name={c.institution_name} status={c.status} canWrite={canWrite} canDisconnect={canDisconnect} />
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          {canWrite && <ConnectBank accounts={free} today={today} label="Connect another bank" variant="secondary" />}
        </>
      )}
      {!canWrite && <p className="text-sm text-muted">Your role can see these connections but not change them.</p>}
    </div>
  );
}

export default function ConnectionsPage() {
  return (
    <>
      <PageHeader title="Bank connections" description="Where your bank feeds come from" actions={<Link href="/banking" className={buttonStyles({ variant: "secondary" })}>Back to Banking</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Loaded /></Suspense></PageBody>
    </>
  );
}
