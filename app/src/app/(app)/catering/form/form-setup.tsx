"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink } from "lucide-react";
import { Button, Card, Checkbox, Field, Input, StatusPill, Textarea, buttonStyles, cn, useToast } from "@/components/ui";
import type { FormSettings } from "@/lib/services/catering-requests";
import { BRAND_COLORS } from "@/lib/brand";
import { newFormLinkAction, saveBookedAction, saveFormNoteAction, setFormEnabledAction, turnOnFormAction } from "../actions";

function CodeBox({ label, code }: { label: string; code: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(code); toast({ tone: "success", title: "Copied" }); }}><Copy aria-hidden className="size-4" />Copy</Button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-surface-sunken p-3 text-xs whitespace-pre-wrap break-all" aria-label={label}>{code}</pre>
    </div>
  );
}

export function FormSetup({ settings, url, origin }: { settings: FormSettings | null; url: string | null; origin: string }) {
  const router = useRouter();
  const toast = useToast();
  const [note, setNote] = React.useState(settings?.note ?? "");
  const [perDay, setPerDay] = React.useState(String(settings?.per_day ?? 1));
  const [showBooked, setShowBooked] = React.useState(settings?.show_booked ?? true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const act = async (k: string, p: () => Promise<{ ok: boolean; message?: string }>, done?: string) => {
    setBusy(k);
    const r = await p();
    setBusy(null);
    if (!r.ok) return toast({ tone: "danger", title: (r as { message: string }).message });
    if (done) toast({ tone: "success", title: done });
    router.refresh();
  };

  if (!settings || !url) {
    return (
      <Card title="Take catering requests on your website">
        <div className="flex flex-col gap-3 text-sm">
          <p>Customers fill in a short form: their name, email or phone, the date, guests and what they’d like. It lands in Catering under Requests, and you’re alerted if you’ve turned on alerts. Nothing is booked until you book it.</p>
          <Button className="self-start" loading={busy === "on"} onClick={() => act("on", turnOnFormAction, "The form is on")}>Turn on the form</Button>
        </div>
      </Card>
    );
  }
  const frame = `<iframe id="levelstone-book" src="${url}" title="Catering request" style="width:100%;min-height:780px;border:0" loading="lazy"></iframe>
<script>addEventListener("message",function(e){if(e.origin==="${origin}"&&e.data&&e.data.levelstoneHeight){document.getElementById("levelstone-book").style.height=e.data.levelstoneHeight+"px"}});</script>`;
  const button = `<a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${BRAND_COLORS.accent};color:${BRAND_COLORS.onAccent};text-decoration:none;font-weight:600">Book us for your event</a>`;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Card title="Your form" action={settings.enabled ? <StatusPill status="accepted" label="On" /> : <StatusPill status="draft" label="Paused" />}>
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap gap-2">
            {settings.enabled && <a href={url} target="_blank" rel="noopener" className={cn(buttonStyles({ variant: "secondary", size: "sm" }))}><ExternalLink aria-hidden className="size-4" />Open the form</a>}
            <Button size="sm" variant="ghost" loading={busy === "en"} onClick={() => act("en", () => setFormEnabledAction(!settings.enabled), settings.enabled ? "Paused: the form says requests are closed" : "The form is on")}>{settings.enabled ? "Pause" : "Turn on"}</Button>
            <Button size="sm" variant="ghost" loading={busy === "new"} onClick={() => { if (confirm("Make a new link? The code on your website stops working until you paste the new code.")) void act("new", newFormLinkAction, "New link made: paste the new code on your website"); }}>New link</Button>
          </div>
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void act("note", () => saveFormNoteAction(note), "Saved"); }}>
            <Field label="A note above the form (optional)" help="Like “Please give us two weeks’ notice” or your minimum order.">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
            </Field>
            <Button type="submit" size="sm" variant="secondary" className="self-start" loading={busy === "note"}>Save the note</Button>
          </form>
          <form aria-label="Booked dates" className="flex flex-col gap-2 border-t border-border pt-4" onSubmit={(e) => { e.preventDefault(); void act("booked", () => saveBookedAction(Number(perDay), showBooked), "Saved"); }}>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={showBooked} onCheckedChange={(c) => setShowBooked(c === true)} />Show booked dates on the form, and don’t take requests for them</label>
            {showBooked && <Field label="A day is booked once it has this many events" help="Cancelled orders don’t count. Only the dates show: never who or what."><Input type="number" inputMode="numeric" min={1} max={20} value={perDay} onChange={(e) => setPerDay(e.target.value)} className="w-24" /></Field>}
            <Button type="submit" size="sm" variant="secondary" className="self-start" loading={busy === "booked"}>Save</Button>
          </form>
        </div>
      </Card>

      <Card title="Put it on your website">
        <div className="flex flex-col gap-5 text-sm">
          <p>Choose one. Either way you paste it once, and changes you make here show up by themselves.</p>
          <CodeBox label="A. The form right on your page" code={frame} />
          <CodeBox label="B. A button that opens the form" code={button} />
          <details>
            <summary className="cursor-pointer font-semibold text-accent">How to paste it with cPanel</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Sign in to GoDaddy, open cPanel, then <strong>File Manager</strong>.</li>
              <li>Open <strong>public_html</strong> and find the page for catering or events (or your home page, often <code>index.html</code>). Make a copy first, to be safe.</li>
              <li>Right-click it, choose <strong>Edit</strong>, and paste the code where the form or button should go, between <code>&lt;body&gt;</code> and <code>&lt;/body&gt;</code>.</li>
              <li><strong>Save Changes</strong>, then open the page in a browser and send yourself a test request.</li>
            </ol>
            <p className="mt-2">WordPress: add a <strong>Custom HTML</strong> block and paste it there. GoDaddy Website Builder: add an <strong>HTML</strong> section.</p>
          </details>
        </div>
      </Card>
    </div>
  );
}
