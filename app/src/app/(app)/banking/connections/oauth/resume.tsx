"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner, Button, buttonStyles, useToast } from "@/components/ui";
import { MapAccounts, openLink, resumable, type BookAccount, type LinkMeta } from "../connect-bank";
import { reconnectedAction } from "../actions";

/**
 * Back from the bank's own sign-in (OAuth) on a phone's browser. Plaid Link picks up where it left
 * off when it's opened again with the same token and this page's address.
 */
export function ResumeLink({ accounts, today }: { accounts: BookAccount[]; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const [state, setState] = React.useState<"start" | "working" | "lost" | { error: string } | { linked: { publicToken: string; meta: LinkMeta } }>("start");
  const started = React.useRef(false);

  const resume = React.useCallback(async () => {
    const r = resumable();
    if (!r || !new URLSearchParams(window.location.search).get("oauth_state_id")) { setState("lost"); return; }
    setState("working");
    try {
      const out = await openLink(r.token, window.location.href);
      if (!("publicToken" in out)) { setState({ error: out.exit ?? "You left before the bank finished connecting." }); return; }
      if (r.mode === "reauth" && r.connectionId) {
        const ok = await reconnectedAction(r.connectionId);
        if (!ok.ok) { setState({ error: ok.message }); return; }
        toast({ tone: "success", title: "Reconnected", description: "New transactions arrive over the next few minutes." });
        router.replace("/banking/connections");
      } else setState({ linked: out });
    } catch {
      setState({ error: "Couldn’t load the bank connection window. Allow cdn.plaid.com and try again." });
    }
  }, [router, toast]);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void resume();
  }, [resume]);

  if (state === "lost") {
    return (
      <Banner tone="warning" title="This bank sign-in can’t be picked up here" action={<Link href="/banking/connections" className={buttonStyles({ variant: "secondary", size: "sm" })}>Start again</Link>}>
        It was started in another tab or browser, or more than half an hour ago. Nothing was connected; start again from Bank connections.
      </Banner>
    );
  }
  if (typeof state === "object" && "error" in state) {
    return (
      <Banner tone="danger" title="Bank not connected" action={<Link href="/banking/connections" className={buttonStyles({ variant: "secondary", size: "sm" })}>Back to Bank connections</Link>}>
        {state.error}
      </Banner>
    );
  }
  if (typeof state === "object" && "linked" in state) {
    return (
      <MapAccounts linked={state.linked} accounts={accounts} today={today}
        onClose={() => router.replace("/banking/connections")}
        onDone={() => { toast({ tone: "success", title: "Bank connected", description: "Its transactions arrive in Banking over the next few minutes." }); router.replace("/banking"); router.refresh(); }} />
    );
  }
  return (
    <div className="flex flex-col items-start gap-3" aria-live="polite">
      <p className="text-sm">Finishing your bank sign-in…</p>
      <Button variant="secondary" loading={state === "working"} onClick={resume}>Continue</Button>
    </div>
  );
}
