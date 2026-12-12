"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { Amount, Banner, Button, Card, Checkbox, Field, Input, formatDate, useToast } from "@/components/ui";
import type { ReminderSettings } from "@/lib/services/reminders";
import type { EstTaxFigures, EstTaxSettings, Installment } from "@/lib/services/estimated-tax";
import { saveEstTax, saveReminders, saveWeekly, sendEstTaxNow, sendWeeklyNow } from "./actions";

type Recent = { subject: string; to_emails: string[]; status: string; sent_at: string | null; transaction_id: string }[];
const QUARTER = ["", "First", "Second", "Third", "Fourth"];

export function AutomationForm({ reminders, weekly, est, inst, figures, recent, recipients, nonprofit, canManage }: {
  reminders: ReminderSettings; weekly: boolean; est: EstTaxSettings; inst: Installment; figures: EstTaxFigures; recent: Recent;
  recipients: { to: string[]; source: "business" | "admins" }; nonprofit: boolean; canManage: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [remOn, setRemOn] = React.useState(reminders.enabled);
  const [days, setDays] = React.useState(reminders.days.join(", "));
  const [weekOn, setWeekOn] = React.useState(weekly);
  const [estOn, setEstOn] = React.useState(est.enabled);
  const [percent, setPercent] = React.useState(String(est.percent));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();

  function run<T>(key: string, fn: () => Promise<{ ok: boolean; message?: string; data?: T }>, done: (d?: T) => string) {
    setError(null);
    setBusy(key);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) { setError(r.message ?? "That didn’t save."); return; }
      toast({ tone: "success", title: done(r.data) });
      router.refresh();
    });
  }
  const dayList = () => days.split(/[\s,]+/).filter(Boolean).map(Number);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {error && <Banner tone="danger" title="That didn’t work">{error}</Banner>}

      <Card title="Overdue invoice reminders">
        <form className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); run("rem", () => saveReminders({ enabled: remOn, days: dayList() }), () => "Overdue reminders saved"); }}>
          <p className="text-muted">
            Your customers get a friendly email when an invoice is past due and still unpaid: what’s still owed, a link to view and pay it, and the invoice PDF.
            It comes from your business name and replies go to your business email.
          </p>
          <Checkbox checked={remOn} onCheckedChange={(v) => setRemOn(v === true)} disabled={!canManage} label="Send overdue reminders automatically" />
          <Field label="Days after the due date" help="Up to 5, separated by commas. Each one is sent once per invoice. One that comes due more than a week before you turn this on is skipped, so customers aren't emailed about old invoices all at once." className="max-w-md">
            <Input value={days} onChange={(e) => setDays(e.target.value)} disabled={!canManage} inputMode="numeric" className="num" />
          </Field>
          <p className="text-xs text-muted">To leave a customer out, open the customer and turn reminders off in their Details. You can also send one now from any overdue invoice.</p>
          {canManage && <div><Button type="submit" variant="secondary" loading={busy === "rem" && pending}>Save</Button></div>}
          {recent.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-semibold text-muted">Recent reminders</p>
              <ul className="flex flex-col gap-1 text-xs text-muted">
                {recent.map((m, i) => (
                  <li key={i}><Link className="text-accent underline underline-offset-2" href={`/sales/invoices/${m.transaction_id}`}>{m.subject}</Link>: {m.status === "sent" && m.sent_at ? `sent ${formatDate(m.sent_at)} to ${m.to_emails.join(", ")}` : "not delivered"}</li>
                ))}
              </ul>
            </div>
          )}
        </form>
      </Card>

      <Card title="Weekly summary">
        <form className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); run("week", () => saveWeekly(weekOn), () => "Weekly summary saved"); }}>
          <p className="text-muted">
            Every Monday, an email about the week before: income and profit against the previous week, each location’s income, what’s in the bank, overdue invoices and bank lines waiting for review.
          </p>
          <Checkbox checked={weekOn} onCheckedChange={(v) => setWeekOn(v === true)} disabled={!canManage} label="Email me a summary every Monday" />
          <p className="break-all text-xs text-muted">Sent to {recipients.to.length ? recipients.to.join(", ") : "nobody yet"} ({recipients.source === "business" ? "your business email" : "every admin, because no business email is set"}).</p>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="secondary" loading={busy === "week" && pending}>Save</Button>
              <Button type="button" variant="secondary" loading={busy === "weekNow" && pending} onClick={() => run("weekNow", () => sendWeeklyNow(), (d) => `Last week’s summary sent to ${d?.to.join(", ")}`)}><Send aria-hidden className="size-4" />Send last week’s now</Button>
            </div>
          )}
        </form>
      </Card>

      <Card title="Quarterly estimated tax reminders">
        <form className="flex flex-col gap-4 text-sm" onSubmit={(e) => { e.preventDefault(); run("est", () => saveEstTax({ enabled: estOn, percent: Number(percent) }), () => "Estimated tax reminders saved"); }}>
          {nonprofit ? (
            <p className="text-muted">Nonprofits don’t pay estimated income tax, so these aren’t sent.</p>
          ) : (
            <>
              <p className="text-muted">
                A week before each IRS due date (Apr 15, Jun 15, Sep 15 and Jan 15), you get an email with your profit for the year so far and roughly what to have paid in estimated tax by then.
                It’s a nudge from your books, not tax advice.
              </p>
              <Checkbox checked={estOn} onCheckedChange={(v) => setEstOn(v === true)} disabled={!canManage} label="Email me before each estimated tax payment" />
              <Field label="Set aside this percentage of profit" help="25% is a common starting point for self-employment plus income tax. Your tax preparer can suggest a better one." className="max-w-xs">
                <Input type="number" min={1} max={60} step={0.1} value={percent} onChange={(e) => setPercent(e.target.value)} disabled={!canManage} className="num" />
              </Field>
              <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
                <dt className="text-muted">Next payment</dt>
                <dd>{QUARTER[inst.quarter]} quarter of {inst.year}, due <span className="num">{formatDate(inst.due)}</span> (reminder on <span className="num">{formatDate(inst.remindOn)}</span>)</dd>
                <dt className="text-muted">Profit so far</dt>
                <dd><Amount cents={figures.profitCents} /> for <span className="num">{formatDate(figures.from)}</span> to <span className="num">{formatDate(figures.through)}</span>{figures.mileageCents ? <>, after <Amount cents={figures.mileageCents} /> of mileage</> : null}</dd>
                <dt className="text-muted">To have paid by then</dt>
                <dd><Amount cents={figures.setAsideCents} /> at {figures.percent}%, less what you’ve already paid this year</dd>
                <dt className="text-muted">Sent to</dt>
                <dd className="break-all">{recipients.to.length ? recipients.to.join(", ") : <span className="text-danger">Nobody yet</span>}<span className="text-muted"> ({recipients.source === "business" ? "your business email" : "every admin, because no business email is set"})</span></dd>
              </dl>
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="secondary" loading={busy === "est" && pending}>Save</Button>
                  <Button type="button" variant="secondary" loading={busy === "estNow" && pending} onClick={() => run("estNow", () => sendEstTaxNow(), (d) => `Estimated tax reminder sent to ${d?.to.join(", ")}`)}><Send aria-hidden className="size-4" />Send the next reminder now</Button>
                </div>
              )}
            </>
          )}
        </form>
      </Card>

      {!canManage && <p className="text-xs text-muted">Only an admin can change automatic emails.</p>}
      <p className="text-xs text-muted">Year-end emails (the review a month before your fiscal year ends, and the tax worksheet after) are in <Link className="text-accent underline underline-offset-2" href="/settings/taxes">Settings, Taxes</Link>.</p>
    </div>
  );
}
