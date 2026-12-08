"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, Send } from "lucide-react";
import { Banner, Button, Card, Field, Select, Table, TBody, Td, Th, THead, Tr, buttonStyles, formatDate, useToast } from "@/components/ui";
import { FORMS_YEAR, NOT_ON_FORM, TAX_FORMS, FORM_KEYS, lineLabel, type TaxFormKey } from "@/lib/tax/forms";
import type { taxOverview } from "@/lib/services/year-end";
import { saveTaxForm, saveTaxLine, sendYearEndNow } from "./actions";

type Overview = Awaited<ReturnType<typeof taxOverview>>;
const TYPE: Record<string, string> = { income: "Income", other_income: "Other income", cost_of_goods_sold: "Cost of goods sold", expense: "Expense", other_expense: "Other expense" };
const KIND: Record<string, string> = { year_end_review: "Review reminder", year_end_pack: "Tax worksheet and reports" };

export function TaxesForm({ o, canManage, canWrite }: { o: Overview; canManage: boolean; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = React.useState<TaxFormKey>(o.form);
  const [pending, start] = React.useTransition();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // lines just chosen, until the refreshed page brings the saved ones
  const [picked, setPicked] = React.useState<Record<string, string>>({});
  const live = o.form === "none" ? null : o.form;
  const s = o.schedule;

  function run<T>(key: string, fn: () => Promise<{ ok: boolean; message?: string; data?: T }>, done: (data?: T) => string) {
    setError(null);
    setBusy(key);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) { setError(r.message ?? "Not saved"); setPicked({}); return; }
      toast({ tone: "success", title: done(r.data) });
      router.refresh();
    });
  }

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {error && <Banner tone="danger" title="That didn’t work">{error}</Banner>}

      <Card title="Your tax form">
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted">
            The year-end tax worksheet adds up your income and expenses on the lines of this form, for you and your tax preparer.
            {!o.chosen && <> We picked it from your business type{o.entityType ? "" : " (not set, so a sole proprietor is assumed)"}: check it’s right.</>}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Form you file" className="min-w-72">
              <Select value={form} onChange={(e) => setForm(e.target.value as TaxFormKey)} disabled={!canManage}>
                {FORM_KEYS.map((k) => <option key={k} value={k}>{TAX_FORMS[k].name}: {TAX_FORMS[k].who}{k === o.defaultForm ? " (default for your business type)" : ""}</option>)}
                <option value="none">None: send the reports without a tax worksheet</option>
              </Select>
            </Field>
            {canManage && <Button onClick={() => run("form", () => saveTaxForm(form), () => "Tax form saved")} loading={busy === "form" && pending} disabled={form === o.form && o.chosen}>Save</Button>}
          </div>
          {!canManage && <p className="text-xs text-muted">Only an admin can change the tax form.</p>}
        </div>
      </Card>

      <Card title="Year-end emails">
        <div className="flex flex-col gap-4 text-sm">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
            <dt className="text-muted">Review reminder</dt>
            <dd><span className="num">{formatDate(s.reviewOn)}</span>, a month before this fiscal year ends on <span className="num">{formatDate(s.current.end)}</span>. What to check before the year closes: uncategorized transactions, bank lines to review, reconciliations, overdue invoices, unpaid bills, deposits and company details.</dd>
            <dt className="text-muted">Tax worksheet and reports</dt>
            <dd><span className="num">{formatDate(s.packOn)}</span>, two days after the year ends. {live ? <>The {TAX_FORMS[live].name} worksheet, </> : "No worksheet (no tax form), only "}the profit and loss, balance sheet and trial balance, as a PDF and spreadsheets.</dd>
            <dt className="text-muted">Sent to</dt>
            <dd className="break-all">
              {o.recipients.to.length ? o.recipients.to.join(", ") : <span className="text-danger">Nobody yet</span>}
              <span className="text-muted"> ({o.recipients.source === "business" ? "your business email" : "every admin, because no business email is set"}; change it in Settings → Contact details)</span>
            </dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <a className={buttonStyles({ variant: "secondary" })} href="/settings/taxes/download?year=last&file=pdf" download><Download aria-hidden className="size-4" />Last year’s pack (PDF)</a>
            {live && <a className={buttonStyles({ variant: "secondary" })} href="/settings/taxes/download?year=last&file=worksheet" download><Download aria-hidden className="size-4" />Last year’s worksheet (CSV)</a>}
            <a className={buttonStyles({ variant: "secondary" })} href="/settings/taxes/download?year=current&file=pdf" download><Download aria-hidden className="size-4" />This year so far (PDF)</a>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={busy === "review" && pending} onClick={() => run("review", () => sendYearEndNow("review"), (d) => `Review reminder sent to ${d?.to.join(", ")}`)}><Send aria-hidden className="size-4" />Send the review reminder now</Button>
              <Button variant="secondary" loading={busy === "pack" && pending} onClick={() => run("pack", () => sendYearEndNow("pack"), (d) => `Last year’s pack sent to ${d?.to.join(", ")}`)}><Send aria-hidden className="size-4" />Email last year’s pack now</Button>
            </div>
          )}
          <p className="text-xs text-muted">“Last year” is {formatDate(s.last.start)} to {formatDate(s.last.end)}. Sending now doesn’t stop the scheduled emails.</p>
          {o.sent.length > 0 && (
            <ul className="flex flex-col gap-1 text-xs text-muted">
              {o.sent.map((m, i) => <li key={i}>{KIND[m.kind]}: {m.status === "sent" && m.sent_at ? <>sent {formatDate(m.sent_at)} to {m.to_emails.join(", ")}</> : "not delivered"}</li>)}
            </ul>
          )}
        </div>
      </Card>

      {live && (
        <section aria-labelledby="lines" className="flex flex-col gap-2">
          <h2 id="lines" className="text-sm font-semibold">Form lines</h2>
          <p className="text-sm text-muted">Where each income and expense account goes on {TAX_FORMS[live].name} ({FORMS_YEAR} line numbers). Automatic lines come from the account’s type and name; choose another and it’s kept for this form.</p>
          <div className="overflow-x-auto rounded-lg border border-border bg-bg">
            <Table>
              <THead><tr><Th>Account</Th><Th>Type</Th><Th className="w-[28rem]">Line</Th></tr></THead>
              <TBody>
                {o.accounts.map((a) => (
                  <Tr key={a.id}>
                    <Td className="wrap-anywhere">{a.label}</Td>
                    <Td className="text-muted">{TYPE[a.account_type]}</Td>
                    <Td>
                      <Select
                        aria-label={`Form line for ${a.label}`}
                        value={picked[a.id] ?? (a.chosen ? a.line ?? "" : "")}
                        disabled={!canWrite || pending}
                        onChange={(e) => {
                          // shown at once; the server's answer replaces it when the page refreshes
                          const v = e.target.value;
                          setPicked((p) => ({ ...p, [a.id]: v }));
                          run(`line-${a.id}`, () => saveTaxLine(a.id, live, v || null), () => `${a.label}: ${v ? lineLabel(live, v) : "automatic"}`);
                        }}
                      >
                        <option value="">Automatic: {a.auto ? lineLabel(live, a.auto) : "not on the form"}</option>
                        {TAX_FORMS[live].lines.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                        <option value={NOT_ON_FORM.code}>{NOT_ON_FORM.label}</option>
                      </Select>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
          <p className="text-xs text-muted">This is a worksheet from your books, not a tax return. Your tax preparer applies the tax rules (such as the 50% limit on meals, or depreciation schedules).</p>
        </section>
      )}
    </div>
  );
}
