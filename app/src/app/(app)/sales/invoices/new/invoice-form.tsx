"use client";
import * as React from "react";
import { FormFiles, type FormFile } from "@/components/app/form-files";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import {
  Amount, Banner, Button, Combobox, DatePicker, Dialog, DialogContent, Field, FormShell, IconButton, Input, Select,
  Table, TBody, Td, Th, THead, Tr, Textarea, buttonStyles, formatMoney, type ComboOption,
} from "@/components/ui";
import { dueDateFromTerms, lineAmountCents } from "@/lib/ledger/post";
import { addCustomer, addItem, saveCreditMemo, saveEstimate, saveEstimateEdit, saveInvoice, saveInvoiceEdit, saveSalesReceiptEdit, saveCreditMemoEdit, saveSalesReceipt, type ActionResult } from "../../actions";
import { parseMoney } from "@/components/ui/format";
import { Checkbox } from "@/components/ui";
import { taxBase, taxOn } from "@/lib/tax-math";
import type { TaxFormData } from "@/lib/services/sales-tax";

export type ItemOption = { id: string; name: string; description: string | null; priceCents: string | null; taxable?: boolean };
export type TermOption = { id: string; name: string; dueDays: number | null; dayOfMonthDue: number | null };

type Line = { key: number; itemId: string | null; description: string; qty: string; rate: string; taxable: boolean };
export type SalesKind = "invoice" | "estimate" | "receipt" | "credit";

export type SalesFormData = {
  customers: ComboOption[];
  customerTerms: Record<string, string>;
  /** tax-exempt customers, with the reason to show on the form */
  customerExempt: Record<string, string>;
  items: ItemOption[];
  incomeAccounts: { id: string; name: string }[];
  depositAccounts: { id: string; name: string }[];
  paymentMethods: { id: string; name: string }[];
  terms: TermOption[];
  today: string;
  defaultTermsId: string | null;
  /** sales tax: on or off, the rates to choose from, the default and each customer's own */
  tax: TaxFormData;
};

/** a saved invoice, loaded into the form for editing */
export type SalesInitial = {
  id: string;
  /** sent back on save, so a save over someone else's change is refused */
  version: number;
  customerId: string;
  termsId: string | null;
  txnDate: string;
  dueDate: string | null;
  docNumber: string;
  memo: string;
  note: string;
  lines: { itemId: string | null; description: string; qty: string; rateCents: string | null; taxable?: boolean }[];
  /** paid or credited so far (for a credit memo: used on invoices); the total can't go below it */
  appliedCents: number;
  /** sales receipts */
  depositToId?: string | null;
  methodId?: string | null;
  refNo?: string;
  /** a receipt in a bank deposit, or tied to a bank line: amount and account stay */
  lockedReason?: string | null;
  /** an invoice saved as a draft: not in the books until it's finished */
  draft?: boolean;
  /** invoices: titled Invoice or Statement for the customer */
  docTitle?: "invoice" | "statement";
  /** below the lines */
  discountPercent?: string | null;
  discountCents?: number;
  shippingCents?: number;
  /** estimates */
  expiresOn?: string | null;
  /** the sales tax rate it was saved with (null: none) */
  taxCodeId?: string | null;
};

const COPY: Record<SalesKind, { title: string; dateLabel: string; numberLabel: string; memoLabel: string; noun: string; cancel: string }> = {
  invoice: { title: "Invoice", dateLabel: "Invoice date", numberLabel: "Invoice number", memoLabel: "Message on the invoice", noun: "invoice", cancel: "/sales" },
  estimate: { title: "Estimate", dateLabel: "Estimate date", numberLabel: "Estimate number", memoLabel: "Message on the estimate", noun: "estimate", cancel: "/sales?type=estimate" },
  receipt: { title: "Sales receipt", dateLabel: "Sale date", numberLabel: "Receipt number", memoLabel: "Message on the receipt", noun: "sales receipt", cancel: "/sales" },
  credit: { title: "Credit memo", dateLabel: "Credit date", numberLabel: "Credit memo number", memoLabel: "Message on the credit memo", noun: "credit memo", cancel: "/sales" },
};

/** "150" / "1,234.5" (dollars, up to 4 dp) → cents as a decimal string ("15000", "123450"), or null */
export function dollarsToCents(text: string): string | null {
  const t = text.replace(/[$,\s]/g, "");
  const m = t.match(/^(-)?(\d*)(?:\.(\d{0,4}))?$/);
  if (!m || (m[2] === "" && !m[3])) return null;
  const frac = (m[3] ?? "").padEnd(4, "0");
  const cents = `${m[2] || "0"}${frac.slice(0, 2)}`.replace(/^0+(?=\d)/, "");
  const rest = frac.slice(2).replace(/0+$/, "");
  return `${m[1] ?? ""}${cents}${rest ? "." + rest : ""}`;
}

const centsToDollars = (c: string | null) => (c == null ? "" : (Number(c) / 100).toFixed(2));
const validQty = (q: string) => /^-?\d*(\.\d{0,4})?$/.test(q.trim()) && q.trim() !== "" && q.trim() !== "-";

function lineCents(l: Line): number | null {
  const rate = dollarsToCents(l.rate);
  if (!l.itemId || !validQty(l.qty) || rate == null) return null;
  try {
    return lineAmountCents(l.qty.trim(), rate);
  } catch {
    return null;
  }
}

export function InvoiceForm({
  kind = "invoice",
  data,
  initial,
  presetCustomerId,
  savedNotice,
}: {
  kind?: SalesKind;
  data: SalesFormData;
  initial?: SalesInitial;
  presetCustomerId: string | null;
  savedNotice: string | null;
}) {
  const { incomeAccounts, terms, today, depositAccounts, paymentMethods } = data;
  const copy = COPY[kind];
  const editing = !!initial;
  const [customers, setCustomers] = React.useState(data.customers);
  const [items, setItems] = React.useState(data.items);
  const [itemDialog, setItemDialog] = React.useState<{ lineKey: number; name: string } | null>(null);
  const [itemRate, setItemRate] = React.useState("");
  const [itemAccount, setItemAccount] = React.useState(incomeAccounts[0]?.id ?? "");
  const [itemError, setItemError] = React.useState<{ message: string; field?: string } | null>(null);
  const [addingItem, startAddingItem] = React.useTransition();
  const [customerId, setCustomerId] = React.useState<string | null>(initial?.customerId ?? presetCustomerId);
  const [termsId, setTermsId] = React.useState<string | null>(
    initial ? initial.termsId : (presetCustomerId && data.customerTerms[presetCustomerId]) || data.defaultTermsId,
  );
  const [txnDate, setTxnDate] = React.useState<string | null>(initial?.txnDate ?? today);
  const [dueTouched, setDueTouched] = React.useState(editing);
  const [dueDate, setDueDate] = React.useState<string | null>(initial?.dueDate ?? null);
  const [docNumber, setDocNumber] = React.useState(initial?.docNumber ?? "");
  const [docTitle, setDocTitle] = React.useState<"invoice" | "statement">(initial?.docTitle ?? "invoice");
  const [memo, setMemo] = React.useState(initial?.memo ?? "");
  const [note, setNote] = React.useState(initial?.note ?? "");
  const [files, setFiles] = React.useState<FormFile[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [depositTo, setDepositTo] = React.useState(initial?.depositToId ?? depositAccounts[0]?.id ?? "");
  const [methodId, setMethodId] = React.useState(initial?.methodId ?? "");
  const [refNo, setRefNo] = React.useState(initial?.refNo ?? "");
  const [applyNow, setApplyNow] = React.useState(true);
  const [expiresOn, setExpiresOn] = React.useState<string | null>(initial?.expiresOn ?? null);
  const [discountMode, setDiscountMode] = React.useState<"percent" | "amount">(initial?.discountCents && !initial.discountPercent ? "amount" : "percent");
  const [discountText, setDiscountText] = React.useState(
    initial?.discountPercent ? String(Number(initial.discountPercent)) : initial?.discountCents ? (initial.discountCents / 100).toFixed(2) : "",
  );
  const [shippingText, setShippingText] = React.useState(initial?.shippingCents ? (initial.shippingCents / 100).toFixed(2) : "");
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [closingPassword, setClosingPassword] = React.useState("");
  const nextKey = React.useRef((initial?.lines.length ?? 1) + 1);
  const [lines, setLines] = React.useState<Line[]>(
    initial && initial.lines.length
      ? initial.lines.map((l, i) => ({ key: i + 1, itemId: l.itemId, description: l.description, qty: l.qty, rate: centsToDollars(l.rateCents), taxable: l.taxable ?? false }))
      : [{ key: 1, itemId: null, description: "", qty: "1", rate: "", taxable: true }],
  );
  // sales tax: a saved document keeps its rate; a new one takes the customer's, else the usual one
  const tax = data.tax;
  const usualCode = (cid: string | null) => (cid && tax.customerCodes[cid]) || tax.defaultCodeId || "";
  const [taxCode, setTaxCode] = React.useState<string>(initial ? initial.taxCodeId ?? "" : usualCode(presetCustomerId));
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [addOpen, setAddOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newEmail, setNewEmail] = React.useState("");
  const [addError, setAddError] = React.useState<string | null>(null);
  const [adding, startAdding] = React.useTransition();

  // due date follows terms + invoice date until the user sets it by hand
  const term = terms.find((t) => t.id === termsId);
  const computedDue = txnDate && term ? dueDateFromTerms(txnDate, term) : txnDate;
  const effectiveDue = dueTouched ? dueDate : computedDue;

  const amounts = lines.map(lineCents);
  const subtotal = amounts.reduce<number>((s, a) => s + (a ?? 0), 0);
  // a discount and shipping below the lines (not on credit memos)
  const adjustable = kind !== "credit";
  const pctOk = /^\d{1,3}(\.\d{1,2})?$/.test(discountText.trim()) && Number(discountText) <= 100;
  const discountBad = adjustable && discountText.trim() !== "" && (discountMode === "percent" ? !pctOk : parseMoney(discountText) == null || parseMoney(discountText)! < 0);
  const shippingBad = adjustable && shippingText.trim() !== "" && (parseMoney(shippingText) == null || parseMoney(shippingText)! < 0);
  const discountCents = !adjustable || discountBad || discountText.trim() === "" ? 0
    : discountMode === "percent" ? Math.round((subtotal * Number(discountText)) / 100) : parseMoney(discountText)!;
  const shippingCents = !adjustable || shippingBad || shippingText.trim() === "" ? 0 : parseMoney(shippingText)!;
  const exempt = !!customerId && !!data.customerExempt[customerId];
  const choice = tax.enabled && !exempt ? tax.choices.find((c) => c.id === taxCode) : undefined;
  const base = choice ? taxBase(lines.map((l, i) => ({ amountCents: amounts[i] ?? 0, taxable: l.taxable })), discountCents, shippingCents, tax.taxShipping) : 0;
  const taxCents = choice ? choice.parts.reduce((s, p) => s + taxOn(base, p), 0) : 0;
  const total = subtotal - discountCents + shippingCents + taxCents;
  const itemOptions: ComboOption[] = items.map((i) => ({ value: i.id, label: i.name, hint: i.priceCents ? formatMoney(Number(i.priceCents)) : undefined }));

  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickItem = (key: number, itemId: string) => {
    const it = items.find((i) => i.id === itemId);
    update(key, { itemId, description: it?.description ?? "", rate: centsToDollars(it?.priceCents ?? null), taxable: it?.taxable ?? true });
  };
  const addLine = () => setLines((ls) => [...ls, { key: nextKey.current++, itemId: null, description: "", qty: "1", rate: "", taxable: true }]);
  const removeLine = (key: number) => setLines((ls) => (ls.length === 1 ? ls : ls.filter((l) => l.key !== key)));

  function chooseCustomer(id: string | null) {
    setCustomerId(id);
    // a customer's usual terms fill in on a new invoice; on an edit, terms stay as saved
    if (!editing && id && data.customerTerms[id]) { setTermsId(data.customerTerms[id]); setDueTouched(false); }
    if (!editing && tax.enabled) setTaxCode(usualCode(id));
  }

  const editingDraft = !!initial?.draft;
  function submit(then: "view" | "new" | "draft") {
    setError(null);
    if (!customerId) return setError({ message: "Choose a customer", field: "customerId" });
    if (!txnDate) return setError({ message: `Enter the ${copy.dateLabel.toLowerCase()}`, field: "txnDate" });
    if (kind === "invoice" && !effectiveDue) return setError({ message: "Enter the due date", field: "dueDate" });
    if (discountBad) return setError({ message: discountMode === "percent" ? "Enter a discount percent from 0 to 100" : "Enter the discount as an amount, like 25 or 25.50", field: "discount" });
    if (shippingBad) return setError({ message: "Enter shipping as an amount, like 12 or 12.50", field: "shippingCents" });
    if (discountCents > subtotal) return setError({ message: "The discount can't be more than the lines add up to", field: "discount" });
    if (kind === "receipt" && !depositTo) return setError({ message: "Choose where the money went", field: "depositToAccountId" });
    const used = lines.filter((l) => l.itemId || l.description.trim());
    const bad = used.findIndex((l) => lineCents(l) == null);
    if (used.length === 0) return setError({ message: "Add at least one line with a product or service" });
    if (bad >= 0) return setError({ message: `Line ${lines.indexOf(used[bad]) + 1}: choose a product or service and enter a quantity and rate` });
    if (initial && total < initial.appliedCents) return setError({ message: `${formatMoney(initial.appliedCents)} has already been paid or credited, so the total can't go below that.` });
    const payloadLines = used.map((l) => ({ itemId: l.itemId, description: l.description, qty: l.qty.trim(), rateCents: dollarsToCents(l.rate)!, ...(tax.enabled ? { taxable: l.taxable } : {}) }));
    const adjust = adjustable
      ? { discountPercent: discountMode === "percent" && discountText.trim() ? discountText.trim() : null, discountCents: discountMode === "amount" ? discountCents : null, shippingCents }
      : {};
    // with sales tax off nothing is sent, and the server charges none
    const taxPart = tax.enabled ? { taxCodeId: taxCode || null } : {};
    const common = { customerId, txnDate, docNumber: docNumber.trim() || null, customerMemo: memo || null, privateNote: note || null, lines: payloadLines, ...adjust, ...taxPart };
    const pw = needsPassword ? closingPassword : null;
    if (uploading) return setError({ message: "A file is still uploading. Save once it’s done." });
    const fileIds = files.map((f) => f.id);
    startTransition(async () => {
      let r: ActionResult | undefined;
      if (kind === "estimate" && initial) r = await saveEstimateEdit(initial.id, { ...common, expiresOn }, initial.version);
      else if (kind === "estimate") r = await saveEstimate({ ...common, expiresOn }, then === "new" ? "new" : "view", fileIds);
      else if (kind === "receipt" && initial) r = await saveSalesReceiptEdit(initial.id, { ...common, depositToAccountId: depositTo, paymentMethodId: methodId || null, refNo: refNo || null }, pw, initial.version);
      else if (kind === "credit" && initial) r = await saveCreditMemoEdit(initial.id, { ...common, applyNow }, pw, initial.version);
      else if (kind === "receipt") r = await saveSalesReceipt({ ...common, depositToAccountId: depositTo, paymentMethodId: methodId || null, refNo: refNo || null }, then === "new" ? "new" : "view", pw, fileIds);
      else if (kind === "credit") r = await saveCreditMemo({ ...common, applyNow }, pw, fileIds);
      else if (initial) r = await saveInvoiceEdit(initial.id, { ...common, dueDate: effectiveDue!, termsId, docTitle }, pw, initial.version, then === "draft" ? "draft" : null);
      else r = await saveInvoice({ ...common, dueDate: effectiveDue!, termsId, docTitle }, then, fileIds);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  function createCustomer() {
    setAddError(null);
    startAdding(async () => {
      const r = await addCustomer({ displayName: newName, email: newEmail });
      if (!r.ok) return setAddError(r.message);
      setCustomers((cs) => [...cs, { value: r.data!.id, label: r.data!.label }].sort((a, b) => a.label.localeCompare(b.label)));
      chooseCustomer(r.data!.id);
      setAddOpen(false);
      setNewName("");
      setNewEmail("");
    });
  }

  function createItem() {
    if (!itemDialog) return;
    setItemError(null);
    const rate = itemRate.trim() === "" ? null : dollarsToCents(itemRate);
    if (itemRate.trim() !== "" && rate == null) return setItemError({ message: "Enter a price like 125 or 125.50", field: "rate" });
    startAddingItem(async () => {
      const r = await addItem({ name: itemDialog.name, rateCents: rate, incomeAccountId: itemAccount });
      if (!r.ok) return setItemError({ message: r.message, field: r.field });
      const it = r.data!;
      setItems((xs) => [...xs, it].sort((a, b) => a.name.localeCompare(b.name)));
      update(itemDialog.lineKey, { itemId: it.id, description: "", rate: centsToDollars(it.priceCents) });
      setItemDialog(null);
      setItemRate("");
    });
  }

  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title={editingDraft ? "Draft invoice" : editing ? `Edit ${copy.noun}` : copy.title}
        meta={docNumber ? `No. ${docNumber}` : "New"}
        balance={
          <>
            <span className="text-xs text-muted">{kind === "invoice" ? "Balance due" : kind === "credit" ? "Credit" : kind === "estimate" ? "Estimate total" : "Amount received"}</span>
            <div className="num text-xl font-bold">{formatMoney(Math.max(0, total - (initial?.appliedCents ?? 0)))}</div>
          </>
        }
        banner={
          error && (!error.field || ["closingPassword", "lines", "discount", "discountPercent", "discountCents", "shippingCents", "taxCodeId"].includes(error.field)) ? <Banner tone="danger" title={`This ${copy.noun} wasn't saved`}>{error.message}</Banner>
          : savedNotice ? <Banner tone="success" title={savedNotice} />
          : editingDraft ? <Banner tone="info" title="Not in your books yet">Save draft keeps it as it is. Finish invoice puts it in your books, so the customer owes it and you can send it.</Banner>
          : initial?.lockedReason ? <Banner tone="info" title="Amount and account are fixed">{initial.lockedReason}</Banner>
          : initial && initial.appliedCents > 0 ? <Banner tone="info" title={`${formatMoney(initial.appliedCents)} is already ${kind === "credit" ? "used on invoices" : "paid or credited"}`}>The customer can’t change, and the total can’t go below that amount.</Banner>
          : undefined
        }
        footerLeft={<Link href={initial ? `/sales/${kind === "receipt" ? "receipts" : kind === "credit" ? "credit-memos" : kind === "estimate" ? "estimates" : "invoices"}/${initial.id}` : copy.cancel} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={
          <>
            {kind === "invoice" && (!editing || editingDraft) && <Button variant="ghost" onClick={() => submit("draft")} disabled={pending}>Save draft</Button>}
            {/* on a phone a new invoice has room for three buttons: Save and new gives way to Save draft */}
            {!editing && kind !== "credit" && <Button variant="secondary" onClick={() => submit("new")} disabled={pending} className={kind === "invoice" ? "hidden sm:inline-flex" : undefined}>Save and new</Button>}
            <Button onClick={() => submit("view")} loading={pending}>{editingDraft ? "Finish invoice" : editing ? "Save changes" : "Save"}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field
              label="Customer"
              required
              error={fieldError("customerId")}
              help={initial && initial.appliedCents > 0 ? "Fixed: payments are applied" : customerId && data.customerExempt[customerId] ? `No sales tax. ${data.customerExempt[customerId]}` : undefined}
            >
              <Combobox
                label="Customer"
                options={customers}
                value={customerId}
                onChange={chooseCustomer}
                placeholder="Choose a customer"
                addNewLabel="Add customer"
                onAddNew={(typed) => { setNewName(typed); setAddOpen(true); }}
                disabled={!!initial && initial.appliedCents > 0}
              />
            </Field>
            {kind === "invoice" && (
              <Field label="Terms">
                <Select value={termsId ?? ""} onChange={(e) => { setTermsId(e.target.value || null); setDueTouched(false); }}>
                  <option value="">None</option>
                  {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label={copy.dateLabel} required error={fieldError("txnDate")}>
              <DatePicker value={txnDate} onChange={setTxnDate} />
            </Field>
            {kind === "invoice" && (
              <Field label="Due date" required error={fieldError("dueDate")} help={dueTouched ? undefined : "Set by the terms"}>
                <DatePicker value={effectiveDue ?? null} onChange={(v) => { setDueTouched(true); setDueDate(v); }} />
              </Field>
            )}
            {kind === "estimate" && (
              <Field label="Expires" error={fieldError("expiresOn")} help="Optional. The customer can’t accept it online after this date.">
                <DatePicker value={expiresOn} onChange={setExpiresOn} />
              </Field>
            )}
            {kind === "receipt" && (
              <>
                <Field label="Deposit to" required error={fieldError("depositToAccountId")} help="Choose the bank account, or hold it to deposit with other payments">
                  <Select value={depositTo} onChange={(e) => setDepositTo(e.target.value)} disabled={!!initial?.lockedReason}>
                    {depositAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </Select>
                </Field>
                <Field label="Payment method">
                  <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                    <option value="">Not recorded</option>
                    {paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                </Field>
                <Field label="Reference no." help="A check number, for example" error={fieldError("refNo")}>
                  <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={40} />
                </Field>
              </>
            )}
            <Field label={copy.numberLabel} help={editing ? undefined : "Leave blank for the next number"} error={fieldError("docNumber")}>
              <Input value={docNumber} onChange={(e) => setDocNumber(e.target.value)} maxLength={21} />
            </Field>
            {kind === "invoice" && (
              <Field label="Title" help="What the customer sees: on the PDF, the email and their link">
                <Select value={docTitle} onChange={(e) => setDocTitle(e.target.value === "statement" ? "statement" : "invoice")}>
                  <option value="invoice">Invoice</option>
                  <option value="statement">Statement</option>
                </Select>
              </Field>
            )}
            {kind === "credit" && (
              <label className="flex items-start gap-2 self-end pb-2 text-sm sm:col-span-2">
                <Checkbox checked={applyNow} onCheckedChange={(c) => setApplyNow(c === true)} className="mt-0.5" />
                <span>Apply it to this customer’s open invoices now, oldest due first. Anything left stays as credit.</span>
              </label>
            )}
          </div>

          <div className="rounded-lg border border-border bg-bg">
            <Table stack>
              <THead>
                <tr>
                  <Th className="w-10">#</Th>
                  <Th className="min-w-56">Product or service</Th>
                  <Th className="min-w-56">Description</Th>
                  <Th numeric className="w-24 min-w-24">Qty</Th>
                  <Th numeric className="w-36 min-w-32">Rate</Th>
                  <Th numeric className="w-32">Amount</Th>
                  {tax.enabled && <Th className="w-14 text-center">Tax</Th>}
                  <Th className="w-12"><span className="sr-only">Remove</span></Th>
                </tr>
              </THead>
              <TBody>
                {lines.map((l, i) => {
                  const a = amounts[i];
                  const n = i + 1;
                  return (
                    <Tr key={l.key} className="max-md:grid-cols-[1.5rem_2fr_3fr_2.25rem]">
                      <Td className="num text-muted">{n}</Td>
                      <Td className="max-md:col-span-2">
                        <Combobox
                          label={`Line ${n} product or service`}
                          options={itemOptions}
                          value={l.itemId}
                          onChange={(v) => pickItem(l.key, v)}
                          placeholder="Choose"
                          addNewLabel="Add product or service"
                          onAddNew={(typed) => { setItemError(null); setItemDialog({ lineKey: l.key, name: typed }); }}
                        />
                      </Td>
                      <Td className="max-md:col-span-3 max-md:col-start-2 max-md:row-start-2"><Input aria-label={`Line ${n} description`} placeholder="Description" value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} /></Td>
                      <Td numeric data-label="Qty" className="max-md:col-start-2 max-md:row-start-3">
                        <Input aria-label={`Line ${n} quantity`} inputMode="decimal" className="num text-right" value={l.qty} aria-invalid={l.qty !== "" && !validQty(l.qty) ? true : undefined} onChange={(e) => update(l.key, { qty: e.target.value })} />
                      </Td>
                      <Td numeric data-label="Rate" className="max-md:col-span-2 max-md:col-start-3 max-md:row-start-3">
                        <Input aria-label={`Line ${n} rate`} inputMode="decimal" className="num text-right" placeholder="0.00" value={l.rate} aria-invalid={l.rate !== "" && dollarsToCents(l.rate) == null ? true : undefined} onChange={(e) => update(l.key, { rate: e.target.value })} />
                      </Td>
                      <Td numeric data-label="Amount" className="max-md:col-span-3 max-md:col-start-2 max-md:row-start-4 max-md:flex max-md:items-baseline max-md:justify-between">{a == null ? <span className="text-muted">—</span> : <Amount cents={a} />}</Td>
                      {tax.enabled && (
                        <Td className="text-center max-md:col-span-3 max-md:col-start-2 max-md:row-start-5 max-md:text-left">
                          <label className="inline-flex items-center gap-2 text-sm">
                            <Checkbox checked={l.taxable} onCheckedChange={(c) => update(l.key, { taxable: c === true })} aria-label={`Line ${n} is taxable`} />
                            <span className="md:hidden">Taxable</span>
                          </label>
                        </Td>
                      )}
                      <Td className="max-md:col-start-4 max-md:row-start-1">
                        <IconButton label={`Remove line ${n}`} icon={<Trash2 />} onClick={() => removeLine(l.key)} disabled={lines.length === 1} />
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <div className="flex flex-wrap items-start justify-between gap-4 border-t border-border p-3">
              <Button variant="secondary" size="sm" onClick={addLine}><Plus aria-hidden className="size-4" />Add line</Button>
              <div className="flex w-full max-w-sm flex-col gap-2 sm:max-w-md sm:pr-14" aria-live="polite">
                {adjustable && (
                  <>
                    <div className="flex items-baseline justify-between gap-6">
                      <span className="text-sm text-muted">Subtotal</span>
                      <span className="num">{formatMoney(subtotal)}</span>
                    </div>
                    {/* on a phone the amount goes under the boxes: all three side by side are wider than the screen */}
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="discount" className="text-sm text-muted">Discount</label>
                      <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                        <Select aria-label="Discount as" className="w-20" value={discountMode} onChange={(e) => setDiscountMode(e.target.value as "percent" | "amount")}>
                          <option value="percent">%</option>
                          <option value="amount">$</option>
                        </Select>
                        <Input id="discount" inputMode="decimal" className="num w-24 text-right" placeholder="0" value={discountText} aria-invalid={discountBad || fieldError("discount") ? true : undefined}
                          aria-describedby={fieldError("discount") ? "discount-err" : undefined} onChange={(e) => setDiscountText(e.target.value)} />
                        <span className="num w-full text-right empty:hidden sm:w-24 sm:empty:inline">{discountCents ? formatMoney(-discountCents) : ""}</span>
                      </div>
                    </div>
                    {fieldError("discount") && <p id="discount-err" className="text-right text-xs text-danger">{fieldError("discount")}</p>}
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="shipping" className="text-sm text-muted">Shipping</label>
                      <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                        <Input id="shipping" inputMode="decimal" className="num w-24 text-right" placeholder="0.00" value={shippingText} aria-invalid={shippingBad || fieldError("shippingCents") ? true : undefined}
                          aria-describedby={fieldError("shippingCents") ? "shipping-err" : undefined} onChange={(e) => setShippingText(e.target.value)} />
                        <span className="num w-full text-right empty:hidden sm:w-24 sm:empty:inline">{shippingCents ? formatMoney(shippingCents) : ""}</span>
                      </div>
                    </div>
                    {fieldError("shippingCents") && <p id="shipping-err" className="text-right text-xs text-danger">{fieldError("shippingCents")}</p>}
                  </>
                )}
                {tax.enabled && !adjustable && (
                  <div className="flex items-baseline justify-between gap-6">
                    <span className="text-sm text-muted">Subtotal</span>
                    <span className="num">{formatMoney(subtotal)}</span>
                  </div>
                )}
                {tax.enabled && (
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="tax-rate" className="text-sm text-muted">Sales tax</label>
                    <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                      {exempt
                        ? <span className="text-sm text-muted">Exempt customer</span>
                        : (
                          <Select id="tax-rate" className="w-44" value={taxCode} onChange={(e) => setTaxCode(e.target.value)} aria-invalid={fieldError("taxCodeId") ? true : undefined}>
                            <option value="">No tax</option>
                            {tax.choices.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.percent}%)</option>)}
                            {taxCode && !tax.choices.some((c) => c.id === taxCode) && <option value={taxCode}>A rate no longer in use</option>}
                          </Select>
                        )}
                      <span className="num w-full text-right empty:hidden sm:w-24 sm:empty:inline">{taxCents ? formatMoney(taxCents) : ""}</span>
                    </div>
                  </div>
                )}
                {fieldError("taxCodeId") && <p className="text-right text-xs text-danger">{fieldError("taxCodeId")}</p>}
                <div className="flex items-baseline justify-between gap-6">
                  <span className="text-sm text-muted">Total</span>
                  <span className="num text-lg font-bold">{formatMoney(total)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Field label={copy.memoLabel} help="Your customer sees this">
              <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={1000} />
            </Field>
            <Field label="Internal note" help="Only people in your books see this">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
            </Field>
          </div>
          {editing
            ? <p className="text-sm text-muted">Its attached files stay as they are; add or remove them on its page.</p>
            : <FormFiles files={files} onChange={setFiles} onBusyChange={setUploading} />}
          {needsPassword && (
            <Field label="Closing password" error={fieldError("closingPassword")} className="max-w-xs" help="The date is on or before your closing date">
              <Input type="password" autoComplete="off" value={closingPassword} onChange={(e) => setClosingPassword(e.target.value)} />
            </Field>
          )}
        </div>
      </FormShell>

      <Dialog open={itemDialog != null} onOpenChange={(o) => !o && setItemDialog(null)}>
        <DialogContent
          title="Add a product or service"
          description="Saved for next time. You can add more detail later."
          footer={<><Button variant="secondary" onClick={() => setItemDialog(null)}>Cancel</Button><Button onClick={createItem} loading={addingItem}>Add</Button></>}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); createItem(); }}>
            {itemError && itemError.field !== "name" && itemError.field !== "rate" && <Banner tone="danger" title="Not added">{itemError.message}</Banner>}
            <Field label="Name" required error={itemError?.field === "name" || !itemError?.field ? itemError?.message : undefined}>
              <Input value={itemDialog?.name ?? ""} onChange={(e) => setItemDialog((d) => d && { ...d, name: e.target.value })} autoFocus maxLength={100} />
            </Field>
            <Field label="Price" help="Optional. Fills in the rate on new lines." error={itemError?.field === "rate" ? itemError.message : undefined}>
              <Input inputMode="decimal" className="num text-right" placeholder="0.00" value={itemRate} onChange={(e) => setItemRate(e.target.value)} />
            </Field>
            <Field label="Income account" help="Where sales of this show up on your profit and loss">
              <Select value={itemAccount} onChange={(e) => setItemAccount(e.target.value)}>
                {incomeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
            <button type="submit" hidden />
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent
          title="Add a customer"
          description="You can fill in the rest of their details later."
          footer={<><Button variant="secondary" onClick={() => setAddOpen(false)}>Cancel</Button><Button onClick={createCustomer} loading={adding}>Add customer</Button></>}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); createCustomer(); }}>
            <Field label="Display name" required error={addError ?? undefined}>
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus maxLength={200} />
            </Field>
            <Field label="Email" help="Where invoices go">
              <Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            </Field>
            <button type="submit" hidden />
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
