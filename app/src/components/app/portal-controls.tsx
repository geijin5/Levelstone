"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, Send } from "lucide-react";
import { Banner, Button, Card, Field, Input, Textarea, formatDate, useToast } from "@/components/ui";
import { emailPortalAction, makePortalAction, removePortalAction } from "@/lib/actions/portal";
import type { PortalInfo } from "@/lib/services/portal";

export function PortalControls({ customerId, defaultTo, portal, canWrite }: { customerId: string; defaultTo: string; portal: PortalInfo | null; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [url, setUrl] = React.useState(portal?.url ?? null);
  const [to, setTo] = React.useState(defaultTo);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const has = !!portal || !!url;
  const run = (f: () => Promise<void>) => start(async () => { setError(null); await f(); });
  return (
    <Card title="Customer portal">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">One private link where this customer sees all your invoices, pays open ones, and downloads a statement.</p>
        {error && <Banner tone="danger" title="That didn’t work">{error}</Banner>}
        {has && (
          <>
            {url ? (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Portal link" className="min-w-0 flex-1"><Input value={url} readOnly onFocus={(e) => e.currentTarget.select()} /></Field>
                <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(url); toast({ tone: "success", title: "Link copied" }); }}><Copy aria-hidden className="size-4" />Copy</Button>
              </div>
            ) : <p className="text-sm">A link is set up. Make a new one to see it here again.</p>}
            {portal && <p className="text-xs text-muted">Made {formatDate(portal.created_at.slice(0, 10))}. {portal.last_opened_at ? `Last opened ${formatDate(portal.last_opened_at.slice(0, 10))}.` : "Not opened yet."}</p>}
          </>
        )}
        {canWrite && (
          <>
            {has && (
              <form className="flex flex-col gap-3" aria-label="Email the portal link" onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  const r = await emailPortalAction(customerId, { to, message });
                  if (!r.ok) { setError(r.message); return; }
                  toast({ tone: "success", title: `Portal link sent to ${r.data?.to.join(", ")}` });
                });
              }}>
                <Field label="Email it to" help="Separate addresses with commas."><Input value={to} onChange={(e) => setTo(e.target.value)} /></Field>
                <Field label="Message (optional)"><Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} /></Field>
                <div><Button type="submit" variant="secondary" loading={pending}><Send aria-hidden className="size-4" />Email the link</Button></div>
              </form>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant={has ? "ghost" : "primary"} disabled={pending} onClick={() => run(async () => {
                if (has && !confirm("Make a new link? The old one will stop working.")) return;
                const r = await makePortalAction(customerId);
                if (!r.ok) { setError(r.message); return; }
                setUrl(r.data!.url);
                toast({ tone: "success", title: has ? "New link made" : "Portal link made" });
                router.refresh();
              })}>{has ? "Make a new link" : "Make a portal link"}</Button>
              {has && <Button variant="ghost" disabled={pending} onClick={() => run(async () => {
                if (!confirm("Turn off the portal? The link will stop working.")) return;
                const r = await removePortalAction(customerId);
                if (!r.ok) { setError(r.message); return; }
                setUrl(null);
                toast({ tone: "success", title: "Portal turned off" });
                router.refresh();
              })}>Turn off</Button>}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
