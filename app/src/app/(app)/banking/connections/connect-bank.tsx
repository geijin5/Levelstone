"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Landmark } from "lucide-react";
import { Banner, Button, ConfirmDialog, DatePicker, Dialog, DialogContent, Field, Select, useToast } from "@/components/ui";
import { connectBankAction, disconnectBankAction, linkTokenAction, reconnectedAction, refreshBankAction } from "./actions";

/**
 * Plaid Link runs in Plaid's own window on top of the page: the person picks their bank and signs
 * in there, so their bank password never reaches us. Its script comes from Plaid's CDN, as Plaid
 * requires; it's loaded only when someone presses Connect.
 */
export type LinkAccount = { id: string; name: string; mask: string | null; type: string; subtype: string | null };
export type LinkMeta = { institution: { name: string } | null; accounts: LinkAccount[] };
type PlaidHandler = { open: () => void; destroy: () => void };
type PlaidFactory = { create: (o: { token: string; receivedRedirectUri?: string; onSuccess: (publicToken: string, meta: LinkMeta) => void; onExit: (err: { display_message?: string | null; error_message?: string } | null) => void }) => PlaidHandler };

const SCRIPT = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
let loading: Promise<PlaidFactory> | null = null;
function loadPlaid(): Promise<PlaidFactory> {
  const w = window as unknown as { Plaid?: PlaidFactory };
  if (w.Plaid) return Promise.resolve(w.Plaid);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (w.Plaid ? resolve(w.Plaid) : reject(new Error("no Plaid")));
    s.onerror = () => { loading = null; reject(new Error("blocked")); };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Some banks sign people in on their own site or app. On a phone's browser that leaves this page
 * altogether and comes back to /banking/connections/oauth, so what we were doing is kept in this
 * tab's session storage (the Link token, never the bank login) for that page to pick up.
 */
const RESUME = "levelstone.plaid-link";
export type Resume = { token: string; mode: "new" | "reauth"; connectionId: string | null; at: number };
const remember = (r: Omit<Resume, "at">) => { try { sessionStorage.setItem(RESUME, JSON.stringify({ ...r, at: Date.now() })); } catch {} };
export const forget = () => { try { sessionStorage.removeItem(RESUME); } catch {} };
/** what to resume, if it was started in this tab within the last 30 minutes (a Link token lasts 4 hours) */
export function resumable(): Resume | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(RESUME) ?? "null") as Resume | null;
    return r && Date.now() - r.at < 30 * 60_000 ? r : null;
  } catch {
    return null;
  }
}

export async function openLink(token: string, receivedRedirectUri?: string): Promise<{ publicToken: string; meta: LinkMeta } | { exit: string | null }> {
  const Plaid = await loadPlaid();
  return new Promise((resolve) => {
    const h = Plaid.create({
      token,
      ...(receivedRedirectUri ? { receivedRedirectUri } : {}),
      onSuccess: (publicToken, meta) => { forget(); resolve({ publicToken, meta }); h.destroy(); },
      onExit: (err) => { forget(); resolve({ exit: err ? err.display_message || "The bank didn’t connect." : null }); h.destroy(); },
    });
    h.open();
  });
}

export type BookAccount = { id: string; name: string; type: "bank" | "credit_card" };

export function ConnectBank({ accounts, today, label = "Connect a bank", variant = "primary" }: { accounts: BookAccount[]; today: string; label?: string; variant?: "primary" | "secondary" }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [linked, setLinked] = React.useState<{ publicToken: string; meta: LinkMeta } | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    const t = await linkTokenAction(null);
    if (!t.ok) { setError(t.message); setBusy(false); return; }
    remember({ token: t.data!.token, mode: "new", connectionId: null });
    try {
      const r = await openLink(t.data!.token);
      if ("publicToken" in r) setLinked(r);
      else if (r.exit) setError(r.exit);
    } catch {
      setError("Couldn’t load the bank connection window. A content blocker may be stopping it; allow cdn.plaid.com and try again.");
    }
    setBusy(false);
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant={variant} loading={busy} onClick={start}><Landmark aria-hidden className="size-4" />{label}</Button>
      {error && <Banner tone="danger" title="Bank not connected">{error}</Banner>}
      {linked && (
        <MapAccounts
          linked={linked}
          accounts={accounts}
          today={today}
          onClose={() => setLinked(null)}
          onDone={() => { setLinked(null); toast({ tone: "success", title: "Bank connected", description: "Its transactions arrive in Banking over the next few minutes." }); router.push("/banking"); router.refresh(); }}
        />
      )}
    </div>
  );
}

const minus = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const kind = (a: LinkAccount) => (a.type === "credit" ? "credit_card" : a.type === "depository" ? "bank" : null);

export function MapAccounts({ linked, accounts, today, onClose, onDone }: { linked: { publicToken: string; meta: LinkMeta }; accounts: BookAccount[]; today: string; onClose: () => void; onDone: () => void }) {
  const bank = linked.meta.institution?.name || "Your bank";
  const [targets, setTargets] = React.useState<Record<string, string>>(() => Object.fromEntries(linked.meta.accounts.map((a) => [a.id, kind(a) ? "new" : "skip"])));
  const [start, setStart] = React.useState<string | null>(minus(today, 90));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const chosen = Object.entries(targets).filter(([, t]) => t !== "skip" && t !== "new").map(([, t]) => t);
  const dupe = chosen.length !== new Set(chosen).size;

  const save = async () => {
    if (!start) { setError({ message: "Choose a start date", field: "startDate" }); return; }
    if (dupe) { setError({ message: "Two bank accounts can’t feed the same account in your books.", field: "accounts" }); return; }
    setBusy(true);
    setError(null);
    const r = await connectBankAction({
      publicToken: linked.publicToken, institutionName: bank, startDate: start,
      accounts: linked.meta.accounts.map((a) => ({ externalId: a.id, target: targets[a.id] })),
    });
    setBusy(false);
    if (!r.ok) setError({ message: r.message, field: r.field });
    else onDone();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent
        title={`Bring in ${bank}`}
        description="Choose where each account’s transactions go in your books. Nothing is added to your books until you review it."
        size="lg"
        footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={save} loading={busy}>Connect</Button></>}
      >
        <div className="flex flex-col gap-4">
          {error && <Banner tone="danger" title="Not connected yet">{error.message}</Banner>}
          {linked.meta.accounts.map((a) => {
            const k = kind(a);
            const options = accounts.filter((b) => b.type === k);
            return (
              <Field key={a.id} label={`${a.name}${a.mask ? ` ··${a.mask}` : ""}`} help={k ? (k === "credit_card" ? "Credit card" : "Bank account") : "Only bank accounts and credit cards can be brought in"}>
                <Select value={targets[a.id]} disabled={!k} onChange={(e) => setTargets({ ...targets, [a.id]: e.target.value })}>
                  {k && <option value="new">New {k === "credit_card" ? "credit card" : "bank"} account: {bank} {a.name}</option>}
                  {options.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  <option value="skip">Don’t bring this one in</option>
                </Select>
              </Field>
            );
          })}
          <Field label="Bring in transactions from" help="Banks share up to two years. If you’ve uploaded statements for an account, it starts the day after the last line you have." error={error?.field === "startDate" ? error.message : undefined}>
            <DatePicker value={start as never} onChange={(v) => setStart(v)} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** the buttons on one connection: refresh, sign in again, disconnect */
export function ConnectionActions({ id, name, status, canWrite, canDisconnect, signInAgain }: { id: string; name: string; status: string; canWrite: boolean; canDisconnect: boolean; signInAgain?: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<null | "refresh" | "reauth" | "disconnect">(null);
  const [confirm, setConfirm] = React.useState(false);

  const refresh = async () => {
    setBusy("refresh");
    const r = await refreshBankAction(id);
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: "Not refreshed", description: r.message });
    const d = r.data!;
    if ("added" in d) toast({ tone: "success", title: d.added ? `${d.added} new ${d.added === 1 ? "line" : "lines"} to review` : "Up to date" });
    else toast({ tone: "warning", title: d.skipped === "busy" ? "Already refreshing" : d.skipped === "needs_reauth" ? "Sign in to your bank again" : "Couldn’t reach the bank", description: d.skipped === "busy" ? "Give it a moment." : undefined });
    router.refresh();
  };
  const reauth = async () => {
    setBusy("reauth");
    const t = await linkTokenAction(id);
    if (!t.ok) { setBusy(null); return toast({ tone: "danger", title: "Couldn’t start", description: t.message }); }
    remember({ token: t.data!.token, mode: "reauth", connectionId: id });
    try {
      const r = await openLink(t.data!.token);
      if ("publicToken" in r) {
        const ok = await reconnectedAction(id);
        if (!ok.ok) toast({ tone: "danger", title: "Not reconnected", description: ok.message });
        else toast({ tone: "success", title: "Reconnected", description: "New transactions arrive over the next few minutes." });
      } else if (r.exit) toast({ tone: "danger", title: "Not reconnected", description: r.exit });
    } catch {
      toast({ tone: "danger", title: "Couldn’t load the bank connection window", description: "Allow cdn.plaid.com and try again." });
    }
    setBusy(null);
    router.refresh();
  };

  return (
    <div className="flex flex-wrap gap-2">
      {canWrite && status === "ok" && <Button size="sm" variant="secondary" loading={busy === "refresh"} onClick={refresh} aria-label={`Refresh ${name}`}>Refresh</Button>}
      {signInAgain}
      {!signInAgain && canWrite && (status === "needs_reauth" || status === "error") && <Button size="sm" loading={busy === "reauth"} onClick={reauth} aria-label={`Sign in to ${name} again`}>Sign in again</Button>}
      {canDisconnect && <Button size="sm" variant="ghost" onClick={() => setConfirm(true)} aria-label={`Disconnect ${name}`}>Disconnect</Button>}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        loading={busy === "disconnect"}
        destructive
        title={`Disconnect ${name}?`}
        body="New transactions stop coming in. Every line already brought in stays, and so do the accounts; you can upload statements to them or connect again later."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          setBusy("disconnect");
          const r = await disconnectBankAction(id);
          setBusy(null);
          setConfirm(false);
          if (!r.ok) toast({ tone: "danger", title: "Not disconnected", description: r.message });
          else { toast({ tone: "success", title: "Disconnected" }); router.refresh(); }
        }}
      />
    </div>
  );
}
