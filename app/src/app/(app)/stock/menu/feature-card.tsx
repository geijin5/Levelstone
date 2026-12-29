"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, Share2 } from "lucide-react";
import { Button, Card, Field, Input, Textarea, useToast } from "@/components/ui";
import type { Feature } from "@/lib/services/stock-menu";
import { clearFeatureAction, setFeatureAction } from "./feature-actions";

const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** a ready-to-post line for Facebook or Instagram: copied, or shared from the phone */
export function postText(f: { name: string; note: string | null; until: string }, business: string, shops: string[], today: string): string {
  const where = shops.length > 1 ? ` at ${shops.slice(0, -1).join(", ")} and ${shops[shops.length - 1]}` : shops.length ? ` at ${shops[0]}` : "";
  const when = f.until <= addDays(today, 6) ? ` through ${weekday(f.until)}` : "";
  return `🍦 This week’s flavor at ${business}: ${f.name}!${f.note ? ` ${f.note}` : ""} Come try it${where}${when}. #icecream #flavoroftheweek`;
}

export function FeatureCard({ feature, suggest, business, shops, today, canWrite, live }: {
  feature: Feature | null; suggest: string | null; business: string; shops: string[]; today: string; canWrite: boolean; live: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const current = feature && feature.until >= today ? feature : null;
  const [v, setV] = React.useState({ name: current?.name ?? suggest ?? "", note: current?.note ?? "", until: current?.until ?? addDays(today, 6) });
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const post = current ? postText(current, business.replace(/\.$/, ""), shops, today) : null;
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  return (
    <Card title="Flavor of the week">
      <div className="flex flex-col gap-4">
        {current
          ? <p className="text-sm">Showing <strong>{current.name}</strong> through {weekday(current.until)}{live ? "." : ", once the website menu is turned on below."}</p>
          : <p className="text-sm text-muted">Pick one and your website shows it wherever you’ve put <code>{"<div data-levelstone-feature></div>"}</code>.</p>}
        {canWrite && (
          <form aria-label="Flavor of the week" className="grid gap-3 sm:grid-cols-[1fr_10rem]" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true); setError(null);
            const r = await setFeatureAction(v);
            setBusy(false);
            if (!r.ok) return setError({ message: r.message, field: r.field });
            toast({ tone: "success", title: `${v.name} is flavor of the week` });
            router.refresh();
          }}>
            <Field label="Flavor" error={err("name")}><Input value={v.name} maxLength={60} onChange={(e) => setV({ ...v, name: e.target.value })} required /></Field>
            <Field label="Last day" error={err("until")}><Input type="date" value={v.until} min={today} onChange={(e) => setV({ ...v, until: e.target.value })} required /></Field>
            <Field label="A line about it (optional)" className="sm:col-span-2"><Input value={v.note} maxLength={200} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="Peaches from the farmers’ market, swirled with graham cracker" /></Field>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" variant="secondary" loading={busy}>{current ? "Change it" : "Show it"}</Button>
              {current && <Button type="button" variant="ghost" onClick={async () => { await clearFeatureAction(); router.refresh(); }}>Stop showing it</Button>}
            </div>
            {error && !error.field && <p className="text-sm text-danger sm:col-span-2">{error.message}</p>}
          </form>
        )}
        {post && (
          <div className="flex flex-col gap-2">
            <Field label="A post for Facebook or Instagram"><Textarea readOnly rows={3} value={post} /></Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(post); toast({ tone: "success", title: "Copied. Paste it into your post." }); }}><Copy aria-hidden className="size-4" />Copy</Button>
              <ShareButton text={post} />
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

const noop = () => () => {};
function ShareButton({ text }: { text: string }) {
  // the phone's share sheet, where there is one (never on the server's first render)
  const canShare = React.useSyncExternalStore(noop, () => "share" in navigator, () => false);
  if (!canShare) return null;
  return <Button size="sm" variant="secondary" onClick={() => navigator.share({ text }).catch(() => {})}><Share2 aria-hidden className="size-4" />Share</Button>;
}
