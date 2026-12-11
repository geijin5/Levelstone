import Link from "next/link";
import { Amount, Table, TBody, Td, TFoot, Th, THead, Tr, cn, formatDate } from "@/components/ui";
import { TYPE_LABEL, txnHref } from "@/lib/util/txn-labels";
import { BUCKETS, GL_LINE_LIMIT, type Aging, type GeneralLedger, type TrialBalance } from "@/lib/services/report-detail";
import type { Report } from "@/lib/services/reports";
import { drillHref, type Compare, type Options } from "@/lib/reports/run";

const link = "text-accent underline-offset-2 hover:underline";

function Frame({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-bg print:border-0">
      <div className="border-b border-border px-4 py-3 text-center">
        <p className="text-base font-semibold">{title}</p>
        <p className="text-xs text-muted">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

/** P&L and balance sheet: one amount per row; account rows open their lines in the general ledger */
export function StatementView({ report, subtitle, opts, fyStart }: { report: Report; subtitle: string; opts: Options; fyStart: string }) {
  const empty = report.rows.every((r) => r.kind !== "account");
  return (
    <Frame title={report.title} subtitle={subtitle}>
      {empty && <p className="px-4 pt-4 text-sm text-muted">No activity in this period.</p>}
      <Table density="compact">
        <caption className="sr-only">{report.title}, {subtitle}</caption>
        <TBody>
          {report.rows.map((r, i) => (
            <Tr key={i} className={cn(r.kind === "total" && "border-t border-border-strong", r.kind === "header" && "bg-surface")}>
              <Td className={cn(r.kind !== "account" && "font-semibold", r.kind === "total" && r.strong && "text-base")} style={{ paddingLeft: `calc(${r.depth} * 1.25rem + 0.75rem)` }}>
                {r.kind === "account" && r.accountId ? <Link href={drillHref(opts, r.accountId, fyStart)} className={link}>{r.label}</Link> : r.label}
              </Td>
              <Td numeric className={cn(r.kind === "total" && "font-semibold", r.kind === "total" && r.strong && "text-base")}>
                {r.kind === "header" ? "" : <Amount cents={r.cents} />}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      {report.notes && <ul className="flex flex-col gap-1 border-t border-border px-4 py-3 text-xs text-muted">{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </Frame>
  );
}

export function LedgerView({ gl, title, subtitle }: { gl: GeneralLedger; title: string; subtitle: string }) {
  return (
    <Frame title={title} subtitle={subtitle}>
      {gl.truncated && <p className="px-4 pt-4 text-sm text-warning">Only the first {GL_LINE_LIMIT.toLocaleString("en-US")} lines are shown. Choose a shorter period or one account.</p>}
      {gl.accounts.length === 0 && <p className="p-4 text-sm text-muted">No entries in this period.</p>}
      <div className="flex flex-col gap-6 p-2 sm:p-4">
        {gl.accounts.map((a) => (
          <section key={a.id} aria-label={a.label} className="flex flex-col gap-1">
            <h3 className="truncate px-2 text-sm font-semibold" title={a.label}>{a.label}</h3>
            <div className="overflow-x-auto">
              <Table density="compact">
                <THead>
                  <tr><Th>Date</Th><Th>Type</Th><Th className="hidden lg:table-cell">No.</Th><Th className="hidden md:table-cell">Name</Th><Th className="hidden xl:table-cell">Memo</Th><Th numeric className="hidden sm:table-cell">Debit</Th><Th numeric className="hidden sm:table-cell">Credit</Th><Th numeric className="sm:hidden">Change</Th><Th numeric>Balance</Th></tr>
                </THead>
                <TBody>
                  <Tr><Td colSpan={2} className="text-muted">Opening balance</Td><Td className="hidden lg:table-cell" /><Td className="hidden md:table-cell" /><Td className="hidden xl:table-cell" /><Td className="hidden sm:table-cell" /><Td className="hidden sm:table-cell" /><Td className="sm:hidden" /><Td numeric><Amount cents={a.opening_cents} /></Td></Tr>
                  {a.lines.map((l, i) => (
                    <Tr key={i}>
                      <Td className="num whitespace-nowrap">{formatDate(l.txn_date)}</Td>
                      <Td className="whitespace-nowrap"><Link href={txnHref(l.txn_type, l.transaction_id)} className={link}>{TYPE_LABEL[l.txn_type] ?? l.txn_type}</Link></Td>
                      <Td className="hidden lg:table-cell">{l.doc_number}</Td>
                      <Td className="hidden max-w-48 truncate md:table-cell">{l.contact}</Td>
                      <Td className="hidden max-w-64 truncate xl:table-cell">{l.memo}</Td>
                      <Td numeric className="hidden sm:table-cell">{l.debit_cents ? <Amount cents={l.debit_cents} /> : ""}</Td>
                      <Td numeric className="hidden sm:table-cell">{l.credit_cents ? <Amount cents={l.credit_cents} /> : ""}</Td>
                      <Td numeric className="sm:hidden"><Amount cents={l.debit_cents - l.credit_cents} /></Td>
                      <Td numeric><Amount cents={l.balance_cents} /></Td>
                    </Tr>
                  ))}
                </TBody>
                <TFoot>
                  <tr>
                    <Td colSpan={2} className="font-semibold">Total</Td><Td className="hidden lg:table-cell" /><Td className="hidden md:table-cell" /><Td className="hidden xl:table-cell" />
                    <Td numeric className="hidden font-semibold sm:table-cell"><Amount cents={a.debit_cents} /></Td>
                    <Td numeric className="hidden font-semibold sm:table-cell"><Amount cents={a.credit_cents} /></Td>
                    <Td className="sm:hidden" />
                    <Td numeric className="font-semibold"><Amount cents={a.closing_cents} /></Td>
                  </tr>
                </TFoot>
              </Table>
            </div>
          </section>
        ))}
      </div>
    </Frame>
  );
}

export function TrialBalanceView({ tb, subtitle, opts, fyStart }: { tb: TrialBalance; subtitle: string; opts: Options; fyStart: string }) {
  return (
    <Frame title="Trial balance" subtitle={subtitle}>
      <Table density="compact">
        <caption className="sr-only">Trial balance, {subtitle}</caption>
        <THead><tr><Th>Account</Th><Th numeric>Debit</Th><Th numeric>Credit</Th></tr></THead>
        <TBody>
          {tb.rows.length === 0 && <Tr><Td colSpan={3} className="text-muted">No balances on this date.</Td></Tr>}
          {tb.rows.map((r, i) => (
            <Tr key={i}>
              <Td className="max-w-72 truncate">{r.id ? <Link href={drillHref(opts, r.id, fyStart)} className={link}>{r.label}</Link> : r.label}</Td>
              <Td numeric>{r.debit_cents ? <Amount cents={r.debit_cents} /> : ""}</Td>
              <Td numeric>{r.credit_cents ? <Amount cents={r.credit_cents} /> : ""}</Td>
            </Tr>
          ))}
        </TBody>
        <TFoot><tr><Td className="font-semibold">Total</Td><Td numeric className="font-semibold"><Amount cents={tb.debit_cents} /></Td><Td numeric className="font-semibold"><Amount cents={tb.credit_cents} /></Td></tr></TFoot>
      </Table>
    </Frame>
  );
}

export function AgingView({ aging, title, subtitle, detail }: { aging: Aging; title: string; subtitle: string; detail: boolean }) {
  const who = aging.kind === "ar" ? "customer" : "vendor";
  const contactHref = (id: string) => (aging.kind === "ar" ? `/customers/${id}` : `/vendors/${id}`);
  if (aging.contacts.length === 0) {
    return <Frame title={title} subtitle={subtitle}><p className="p-4 text-sm text-muted">{aging.kind === "ar" ? "Nobody owed you anything on this date." : "You didn’t owe anyone on this date."}</p></Frame>;
  }
  if (detail) {
    return (
      <Frame title={title} subtitle={subtitle}>
        <div className="flex flex-col gap-6 p-2 sm:p-4">
          {aging.contacts.map((c) => (
            <section key={c.contact_id} aria-label={c.name} className="flex flex-col gap-1">
              <h3 className="truncate px-2 text-sm font-semibold"><Link href={contactHref(c.contact_id)} className={link}>{c.name}</Link></h3>
              <Table density="compact">
                <THead><tr><Th>Document</Th><Th className="hidden sm:table-cell">Date</Th><Th className="hidden sm:table-cell">Due</Th><Th numeric>Days late</Th><Th numeric>Open</Th></tr></THead>
                <TBody>
                  {c.docs.map((d) => (
                    <Tr key={d.id}>
                      <Td className="whitespace-nowrap"><Link href={txnHref(d.txn_type, d.id)} className={link}>{TYPE_LABEL[d.txn_type] ?? d.txn_type}{d.doc_number ? ` ${d.doc_number}` : ""}</Link></Td>
                      <Td className="num hidden whitespace-nowrap sm:table-cell">{formatDate(d.txn_date)}</Td>
                      <Td className="num hidden whitespace-nowrap sm:table-cell">{d.due_date ? formatDate(d.due_date) : "—"}</Td>
                      <Td numeric>{d.days_late || "—"}</Td>
                      <Td numeric><Amount cents={d.open_cents} /></Td>
                    </Tr>
                  ))}
                </TBody>
                <TFoot><tr><Td colSpan={3} className="hidden font-semibold sm:table-cell">Total</Td><Td className="font-semibold sm:hidden">Total</Td><Td numeric className="font-semibold"><Amount cents={c.total_cents} /></Td></tr></TFoot>
              </Table>
            </section>
          ))}
          <p className="flex justify-between px-2 text-base font-semibold"><span>Total</span><Amount cents={aging.total_cents} /></p>
        </div>
      </Frame>
    );
  }
  return (
    <Frame title={title} subtitle={subtitle}>
      <div className="overflow-x-auto">
        <Table density="compact">
          <caption className="sr-only">{title}, {subtitle}, by {who} and age</caption>
          <THead>
            <tr><Th>{who === "customer" ? "Customer" : "Vendor"}</Th>{BUCKETS.map((b, i) => <Th key={b} numeric className={cn("hidden md:table-cell")}>{b}</Th>)}<Th numeric>Total</Th></tr>
          </THead>
          <TBody>
            {aging.contacts.map((c) => (
              <Tr key={c.contact_id}>
                <Td className="max-w-56 truncate"><Link href={contactHref(c.contact_id)} className={link}>{c.name}</Link></Td>
                {c.buckets.map((v, i) => <Td key={i} numeric className={cn("hidden md:table-cell")}>{v ? <Amount cents={v} /> : ""}</Td>)}
                <Td numeric className="font-semibold"><Amount cents={c.total_cents} /></Td>
              </Tr>
            ))}
          </TBody>
          <TFoot>
            <tr><Td className="font-semibold">Total</Td>{aging.buckets.map((v, i) => <Td key={i} numeric className={cn("font-semibold", "hidden md:table-cell")}><Amount cents={v} /></Td>)}<Td numeric className="font-semibold"><Amount cents={aging.total_cents} /></Td></tr>
          </TFoot>
        </Table>
      </div>
      <p className="px-4 py-2 text-xs text-muted md:hidden">On a phone only the totals are shown. Turn your screen, or choose the Detail view, to see the ages.</p>
    </Frame>
  );
}

/** a statement with a column per location (or other split) and the total */
export function CompareView({ compare, subtitle }: { compare: Compare; subtitle: string }) {
  const empty = compare.rows.every((r) => r.kind !== "account");
  return (
    <Frame title={compare.title} subtitle={subtitle}>
      {empty && <p className="px-4 pt-4 text-sm text-muted">No activity in this period.</p>}
      <div className="overflow-x-auto">
        <Table density="compact">
          <caption className="sr-only">{compare.title}, {subtitle}</caption>
          <THead>
            <tr><Th><span className="sr-only">Account</span></Th>{compare.columns.map((c) => <Th key={c} numeric className="max-w-40 whitespace-normal">{c}</Th>)}</tr>
          </THead>
          <TBody>
            {compare.rows.map((r, i) => (
              <Tr key={i} className={cn(r.kind === "total" && "border-t border-border-strong", r.kind === "header" && "bg-surface")}>
                <Td className={cn("min-w-48", r.kind !== "account" && "font-semibold")} style={{ paddingLeft: `calc(${r.depth} * 1.25rem + 0.75rem)` }}>{r.label}</Td>
                {r.kind === "header"
                  ? compare.columns.map((c) => <Td key={c} />)
                  : r.cents.map((c, j) => <Td key={j} numeric className={cn(r.kind === "total" && "font-semibold", j === r.cents.length - 1 && "border-l border-border")}><Amount cents={c} /></Td>)}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </Frame>
  );
}
