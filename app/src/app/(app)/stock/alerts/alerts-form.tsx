"use client";
import * as React from "react";
import { BellRing } from "lucide-react";
import { useRouter } from "next/navigation";
import { Banner, Button, Card, Checkbox, Field, Input, useToast } from "@/components/ui";
import type { AlertPrefs, SmsState } from "@/lib/services/alerts";
import { confirmSmsAction, pushKeyAction, pushRegisteredAction, removeSmsAction, savePrefsAction, startSmsAction, subscribeAction, testAlertAction, unsubscribeAction } from "./actions";

type Support = "checking" | "yes" | "no" | "ios-install" | "insecure";
const b64 = (s: string) => { const p = (s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(p), (c) => c.charCodeAt(0)); };

export function AlertsForm({ initial, email, money = true }: { initial: AlertPrefs & { devices: number; sms: SmsState }; email: string; money?: boolean }) {
  const toast = useToast();
  const sms = initial.sms;
  const [p, setP] = React.useState<AlertPrefs>({ byEmail: initial.byEmail, byPush: initial.byPush, soldOut: initial.soldOut, runningLow: initial.runningLow, readings: initial.readings,
    requests: initial.requests, catering: initial.catering, breakEven: initial.breakEven, bySms: initial.bySms });
  const [support, setSupport] = React.useState<Support>("checking");
  const [here, setHere] = React.useState<PushSubscription | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    void (async () => {
      if (!window.isSecureContext) return setSupport("insecure");
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setSupport(ios && !installed ? "ios-install" : "no");
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = (await reg?.pushManager.getSubscription()) ?? null;
      // the phone may still hold a subscription the server has dropped: then it isn't "on" here
      const known = sub ? await pushRegisteredAction(sub.endpoint) : null;
      setHere(sub && known?.ok && known.data ? sub : null);
      setSupport("yes");
    })();
  }, []);

  async function save(next: AlertPrefs) {
    setP(next);
    const r = await savePrefsAction(next);
    if (!r.ok) toast({ tone: "danger", title: r.message });
  }

  async function turnOnHere() {
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") { toast({ tone: "danger", title: "Notifications are blocked for this site. Allow them in your phone’s settings, then try again." }); return; }
      const key = await pushKeyAction();
      if (!key.ok) { toast({ tone: "danger", title: key.message }); return; }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      // always a fresh subscription with the server's current key: an old one may be dead or made with another key
      await (await reg.pushManager.getSubscription())?.unsubscribe().catch(() => false);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key.data!) });
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const r = await subscribeAction({ endpoint: json.endpoint, keys: json.keys, label: navigator.userAgent.slice(0, 100) });
      if (!r.ok) { toast({ tone: "danger", title: r.message }); return; }
      setHere(sub);
      if (!p.byPush) await save({ ...p, byPush: true });
      toast({ tone: "success", title: "Notifications are on for this phone" });
    } catch (e) {
      toast({ tone: "danger", title: `Couldn’t turn on notifications here: ${(e as Error).message}` });
    } finally { setBusy(false); }
  }

  async function turnOffHere() {
    if (!here) return;
    await unsubscribeAction(here.endpoint);
    await here.unsubscribe().catch(() => {});
    setHere(null);
    toast({ tone: "success", title: "Notifications are off for this phone" });
  }

  const box = (key: keyof AlertPrefs, label: string, help?: string) => (
    <div>
      <Checkbox checked={p[key]} onCheckedChange={(v) => void save({ ...p, [key]: v === true })} label={label} />
      {help && <p className="ml-7 text-sm text-muted">{help}</p>}
    </div>
  );

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Card title="What to tell you about">
        <div className="flex flex-col gap-3">
          {box("soldOut", "Something runs out", "An item reaches zero at a shop, so it shows sold out on your website too")}
          {box("runningLow", "Something gets low", "An item reaches its running-low level")}
          {box("readings", "A checklist reading is off", "Like a freezer warmer than it should be")}
          {box("requests", "A catering request comes in", "From the booking form on your website")}
          {box("catering", "A catering order is tomorrow", "The day before, with the time, place and stock to bring")}
          {money && box("breakEven", "A shop falls behind its break-even", "When it’s further behind for the month than you set on Break-even; at most once a week")}
        </div>
      </Card>
      <Card title="How">
        <div className="flex flex-col gap-4">
          {box("byEmail", `By email to ${email}`)}
          <div className="flex flex-col gap-2">
            {box("byPush", "As a notification on my phone")}
            {p.byPush && (
              <div className="ml-7 flex flex-col gap-2 text-sm">
                {support === "yes" && (here
                  ? <div className="flex flex-wrap items-center gap-2"><span className="text-success">On for this phone.</span><Button size="sm" variant="ghost" onClick={() => void turnOffHere()}>Turn off here</Button></div>
                  : <Button size="sm" className="self-start" loading={busy} onClick={() => void turnOnHere()}><BellRing aria-hidden className="size-4" />Turn on for this phone</Button>)}
                {support === "ios-install" && <Banner tone="info" title="On iPhone, add Levelstone to your Home Screen first">In Safari, tap Share → Add to Home Screen, open Levelstone from that icon, and come back to this page.</Banner>}
                {support === "no" && <p className="text-muted">This browser can’t show notifications. Open Levelstone on your phone (from its home-screen icon on iPhone) to turn them on there.</p>}
                {support === "insecure" && <p className="text-muted">Notifications need Levelstone’s https:// address.</p>}
                <p className="text-muted">{initial.devices === 0 ? "No phones are set up yet." : `${initial.devices} ${initial.devices === 1 ? "phone or browser is" : "phones or browsers are"} set up for you.`} Turn it on on each phone you want alerts on.</p>
              </div>
            )}
          </div>
        </div>
        <TextSetup sms={sms} on={p.bySms} onChange={(v) => void save({ ...p, bySms: v })} />
      </Card>
      <Button variant="secondary" className="self-start" onClick={async () => {
        const r = await testAlertAction();
        if (!r.ok) return toast({ tone: "danger", title: r.message });
        const d = r.data!;
        if (d.none) return toast({ tone: "danger", title: "Turn on email, phone notifications or texts first" });
        if (p.byPush && d.phones === 0 && !d.emails) return toast({ tone: "danger", title: "No phone is set up yet. Tap “Turn on for this phone” first." });
        if (d.problems.length) {
          if (d.removed) setHere(null);
          return toast({ tone: "danger", title: `${d.pushes ? `Sent to ${d.pushes}, but not` : "Not sent"} to ${d.problems.length} ${d.problems.length === 1 ? "phone" : "phones"}: ${d.problems.join("; ")}.${d.removed ? " Tap “Turn on for this phone” to set it up again." : ""}` });
        }
        const ways = [d.emails ? "by email" : "", d.pushes ? `to ${d.pushes} ${d.pushes === 1 ? "phone" : "phones"}` : "", d.texts ? "by text" : ""].filter(Boolean);
        toast({ tone: "success", title: `Test sent ${ways.join(" and ")}`.trim() });
      }}>Send me a test</Button>
    </div>
  );
}

/** a phone number for texts: checked with a code before anything is sent to it */
function TextSetup({ sms, on, onChange }: { sms: SmsState; on: boolean; onChange: (v: boolean) => void }) {
  const router = useRouter();
  const toast = useToast();
  const [phone, setPhone] = React.useState("");
  const [code, setCode] = React.useState("");
  const [sent, setSent] = React.useState<string | null>(sms.waiting ? sms.phone : null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  if (!sms.configured) return <p className="text-sm text-muted">Text messages aren’t set up on this server yet. The owner adds a Twilio account to the server’s settings to turn them on (see the guide, step 41).</p>;
  if (sms.verified && sms.phone && !sent) return (
    <div className="flex flex-col gap-2">
      <Checkbox checked={on} onCheckedChange={(v) => onChange(v === true)} label={`By text to ${sms.phone}`} />
      <div className="ml-7 flex flex-wrap gap-2 text-sm">
        <Button size="sm" variant="ghost" onClick={() => setSent("")}>Use another number</Button>
        <Button size="sm" variant="ghost" onClick={async () => { await removeSmsAction(); toast({ tone: "success", title: "Texts are off and the number is removed" }); router.refresh(); }}>Remove the number</Button>
      </div>
      <p className="ml-7 text-sm text-muted">Reply STOP to any text to stop them. Each text costs the business about a cent.</p>
    </div>
  );
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">By text message</p>
      {sent == null || sent === "" ? (
        <form aria-label="Phone for texts" className="flex flex-wrap items-end gap-2" onSubmit={async (ev) => {
          ev.preventDefault(); setBusy("send");
          const r = await startSmsAction(phone); setBusy(null);
          if (!r.ok) return setErr(r.message);
          setErr(null); setSent(r.data!); setCode("");
        }}>
          <Field label="Mobile number" error={err ?? undefined}><Input type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(406) 555-0100" required /></Field>
          <Button type="submit" size="sm" loading={busy === "send"}>Text me a code</Button>
        </form>
      ) : (
        <form aria-label="Code from the text" className="flex flex-wrap items-end gap-2" onSubmit={async (ev) => {
          ev.preventDefault(); setBusy("check");
          const r = await confirmSmsAction(code); setBusy(null);
          if (!r.ok) return setErr(r.message);
          setErr(null); setSent(null); toast({ tone: "success", title: "Texts are on" }); router.refresh();
        }}>
          <Field label={`Code sent to ${sent}`} error={err ?? undefined}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} required /></Field>
          <Button type="submit" size="sm" loading={busy === "check"}>Check the code</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => { setSent(""); setErr(null); }}>Change the number</Button>
        </form>
      )}
    </div>
  );
}
