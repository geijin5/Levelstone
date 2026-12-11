import { TYPE_LABEL } from "@/lib/util/txn-labels";
import { BUCKETS } from "@/lib/services/report-detail";
import type { Ran } from "./run";

/** money as a plain number a spreadsheet reads: 1234.5 → "1234.50", no symbols or grouping */
const m = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2));

/** RFC 4180 quoting; cells starting with = + - @ are prefixed so a spreadsheet won't run them */
function cell(v: string): string {
  let s = v;
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** rows of cells as a CSV file, with the same quoting and BOM as the report exports */
export const csvOf = (rows: string[][]) => String.fromCharCode(0xfeff) + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";

export function toCsv(title: string, subtitle: string, r: Ran): string {
  const rows: string[][] = [[title], [subtitle], []];
  switch (r.kind) {
    case "statement":
      rows.push(["Account", "Amount"]);
      for (const x of r.report.rows) rows.push([`${"  ".repeat(x.depth)}${x.label}`, x.kind === "header" ? "" : m(x.cents)]);
      if (r.report.notes) rows.push([], ...r.report.notes.map((n) => [n]));
      break;
    case "gl":
      rows.push(["Account", "Date", "Type", "No.", "Name", "Memo", "Debit", "Credit", "Balance"]);
      for (const a of r.gl.accounts) {
        rows.push([a.label, "", "Opening balance", "", "", "", "", "", m(a.opening_cents)]);
        for (const l of a.lines) rows.push([a.label, l.txn_date, TYPE_LABEL[l.txn_type] ?? l.txn_type, l.doc_number ?? "", l.contact ?? "", l.memo ?? "", l.debit_cents ? m(l.debit_cents) : "", l.credit_cents ? m(l.credit_cents) : "", m(l.balance_cents)]);
        rows.push([`Total ${a.label}`, "", "", "", "", "", m(a.debit_cents), m(a.credit_cents), m(a.closing_cents)]);
      }
      if (r.gl.truncated) rows.push([], ["Only the first 5000 lines are included. Choose a shorter period or one account."]);
      break;
    case "tb":
      rows.push(["Account", "Debit", "Credit"]);
      for (const x of r.tb.rows) rows.push([x.label, x.debit_cents ? m(x.debit_cents) : "", x.credit_cents ? m(x.credit_cents) : ""]);
      rows.push(["Total", m(r.tb.debit_cents), m(r.tb.credit_cents)]);
      break;
    case "aging":
      if (r.opts.detail) {
        rows.push(["Name", "Type", "No.", "Date", "Due", "Days past due", "Age", "Open balance"]);
        for (const c of r.aging.contacts) for (const d of c.docs) rows.push([c.name, TYPE_LABEL[d.txn_type] ?? d.txn_type, d.doc_number ?? "", d.txn_date, d.due_date ?? "", String(d.days_late), BUCKETS[d.bucket], m(d.open_cents)]);
      } else {
        rows.push(["Name", ...BUCKETS, "Total"]);
        for (const c of r.aging.contacts) rows.push([c.name, ...c.buckets.map(m), m(c.total_cents)]);
      }
      rows.push(["Total", ...(r.opts.detail ? ["", "", "", "", "", ""] : r.aging.buckets.map(m)), m(r.aging.total_cents)]);
      break;
    case "compare":
      rows.push(["Account", ...r.compare.columns]);
      for (const x of r.compare.rows) rows.push([`${"  ".repeat(x.depth)}${x.label}`, ...(x.kind === "header" ? r.compare.columns.map(() => "") : x.cents.map(m))]);
      break;
  }
  // a BOM so Excel reads accents and emoji as UTF-8
  return String.fromCharCode(0xfeff) + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
