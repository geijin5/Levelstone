import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { plaidConfigured } from "@/lib/banking/plaid";
import { squareConfigured } from "@/lib/banking/square";
import { listConnections, type ConnectionRow } from "@/lib/services/bank-connections";
import { Banner, Card, EmptyState, StatusPill, buttonStyles, formatDate, type Status } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ConnectBank, ConnectionActions, type BookAccount } from "./connect-bank";
import { ConnectSquare, SquareSignInAgain } from "./square-connect";

export const metadata: Metadata = { title: "Bank connections" };

const STATUS: Record<ConnectionRow["status"], { pill: Status; label: string; help?: string }> = {
  ok: { pill: "reconciled", label: "Connected" },
  needs_reauth: { pill: "overdue", label: "Needs you to sign in", help: "Your bank wants you to sign in again before it shares new transactions. Nothing already brought in is lost." },
  error: { pill: "partial", label: "Couldn’t sync", help: "The last try to reach your bank didn’t work. Refreshing later usually fixes it; if not, sign in again." },
  disconnected: { pill: "voided", label: "Cut off at the bank", help: "Access was withdrawn at your bank, so no new transactions come in. Disconnect it here, then connect again if you want the feed back." },
};

/** what came back from Square's sign-in page (api/square/callback), as a code: never text from the address */
const SQUARE_RESULT: Record<string, { tone: "success" | "danger"; title: string; body: string }> = {
  connected: { tone: "success", title: "Square connected", body: "Its sales, fees, refunds and payouts arrive in Banking over the next few minutes." },
  reconnected: { tone: "success", title: "Square reconnected", body: "New activity arrives over the next few minutes." },
  denied: { tone: "danger", title: "Square wasn’t connected", body: "Access wasn’t allowed on Square’s page. Nothing was saved." },
  expired: { tone: "danger", title: "Square wasn’t connected", body: "That sign-in took too long or started in another browser. Press Connect Square again." },
  switched: { tone: "danger", title: "Square wasn’t connected", body: "You switched to different books while signing in. Switch back and connect again." },
  role: { tone: "danger", title: "Square wasn’t connected", body: "Your role can’t connect accounts. Ask an admin of these books." },
  off: { tone: "danger", title: "Square isn’t switched on here", body: "The server needs SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET." },
  already: { tone: "danger", title: "Already connected", body: "That Square account is already connected." },
  other_account: { tone: "danger", title: "A different Square account", body: "You signed in to a different Square account from the one connected here. Sign in with the same one, or disconnect it and connect the other." },
  currency: { tone: "danger", title: "Square wasn’t connected", body: "That Square account works in a different currency from these books." },
  target: { tone: "danger", title: "Square wasn’t connected", body: "That account in your books can’t take the Square feed. Try again and let Levelstone make a new Square account." },
  failed: { tone: "danger", title: "Square wasn’t connected", body: "Square didn’t finish connecting. Nothing was saved; try again in a minute." },
};

/** S06: the banks this company's feeds come from */
async function Loaded({ searchParams }: { searchParams: Promise<{ square?: string; square_error?: string }> }) {
  const sp = await searchParams;
  const result = SQUARE_RESULT[sp.square ?? sp.square_error ?? ""];
  const { db, company, today } = await appContext();
  const canWrite = can(company.role, "write");
  const canDisconnect = can(company.role, "manage_company");
  const connections = await listConnections(db, company.id);

  const plaid = plaidConfigured(), sq = squareConfigured();
  if (!plaid && !sq) {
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

  const connectButtons = (first: boolean) => (
    <div className="flex flex-wrap gap-2">
      {plaid && <ConnectBank accounts={free} today={today} label={first ? "Connect a bank" : "Connect another bank"} variant={first ? "primary" : "secondary"} />}
      {sq && <ConnectSquare accounts={free} today={today} variant={first && !plaid ? "primary" : "secondary"} />}
    </div>
  );

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {result && <Banner tone={result.tone} title={result.title}>{result.body}</Banner>}
      {sq && <p className="text-sm text-muted">Use Square? Connect it directly: you sign in on Square’s own page, and your card sales, fees, refunds and payouts come in to review.</p>}
      {plaid && <p className="text-sm text-muted">
        Connect your bank once and its transactions arrive in Banking on their own, usually within a day of clearing. You sign in to your bank in a window run by Plaid, which connects to banks for apps like this one: your bank password never reaches us, and nothing can move money.
      </p>}
      {connections.length === 0 ? (
        <EmptyState icon={<Landmark />} title="No banks connected" body="Connect a bank account or credit card to stop downloading statements."
          action={canWrite ? connectButtons(true) : undefined} />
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
                      <ConnectionActions id={c.id} name={c.institution_name} status={c.status} canWrite={canWrite} canDisconnect={canDisconnect}
                        signInAgain={c.provider === "square" && canWrite && (c.status === "needs_reauth" || c.status === "error") ? <SquareSignInAgain id={c.id} name={c.institution_name} /> : undefined} />
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          {canWrite && connectButtons(false)}
        </>
      )}
      {!canWrite && <p className="text-sm text-muted">Your role can see these connections but not change them.</p>}
    </div>
  );
}

export default function ConnectionsPage({ searchParams }: { searchParams: Promise<{ square?: string; square_error?: string }> }) {
  return (
    <>
      <PageHeader title="Bank connections" description="Where your bank feeds come from" actions={<Link href="/banking" className={buttonStyles({ variant: "secondary" })}>Back to Banking</Link>} />
      <PageBody><Suspense fallback={<TableSkeleton rows={4} />}><Loaded searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
