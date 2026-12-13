"use client";
import * as React from "react";
import { FormFiles, type FormFile } from "@/components/app/form-files";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import {
  Amount, Banner, Button, Checkbox, Combobox, DatePicker, Dialog, DialogContent, Field, FormShell, IconButton, Input, Select, Textarea,
  buttonStyles, formatMoney, type ComboOption,
} from "@/components/ui";
import { dueDateFromTerms, lineAmountCents } from "@/lib/ledger/post";
import { dollarsToCents } from "../sales/invoices/new/invoice-form";
import { addPurchaseItem, addVendor, saveBill, saveExpense, saveMoneyInEdit, saveVendorCredit, updatePurchaseAction } from "./actions";
import type { ActionResult } from "@/lib/actions/result";

/** money_in: a card credit or bank deposit filed from a bank line, split by category (edit only) */
export type PurchaseKind = "bill" | "expense" | "credit" | "money_in";

/** own: the owner's own money, not a bank account or card of the business */
export type PayFrom = { id: string; name: string; isCard: boolean; own: boolean; balanceCents: number };
/** under a "Paid from" box */
export const payFromHelp = (a: PayFrom | undefined) =>
  !a ? undefined : a.own ? "Your personal card or cash. No business bank balance changes." : `Balance ${formatMoney(a.balanceCents)}${a.isCard ? " owed" : ""}`;

export type PurchaseFormData = {
  vendors: ComboOption[];
  payees: ComboOption[];
  vendorTerms: Record<string, string>;
  categories: ComboOption[];
  expenseAccounts: { id: string; name: string }[];
  payFrom: PayFrom[];
  paymentMethods: { id: string; name: string }[];
  items: { id: string; name: string; description: string | null; costCents: string | null }[];
  terms: { id: string; name: string; dueDays: number | null; dayOfMonthDue: number | null }[];
  today: string;
  defaultTermsId: string | null;
};

/** a saved document being edited: what the form starts from */
export type PurchaseInitial = {
  id: string; version: number; vendorId: string | null; termsId: string | null; txnDate: string; dueDate: string | null; docNumber: string;
  payFromId: string | null; asCheck: boolean; methodId: string | null; note: string;
  cats: { accountId: string; description: string; amountCents: number }[];
  items: { itemId: string; description: string; qty: string; rateCents: string | null }[];
  /** paid on a bill, or used against bills on a credit: the total can't drop below it */
  usedCents: number;
  /** filed from a bank line: amount and account follow the bank */
  fromBank: boolean;
  /** reconciled: date, amount and account stay */
  reconciled: boolean;
  /** money in only: its title ("Card credit", "Bank deposit") and where Cancel goes */
  title?: string;
  viewHref?: string;
};

type CatLine = { key: number; accountId: string | null; description: string; amount: string };
type ItemLine = { key: number; itemId: string | null; description: string; qty: string; rate: string };

const COPY: Record<PurchaseKind, { title: string; who: string; date: string; number: string; noun: string; total: string }> = {
  bill: { title: "Bill", who: "Vendor", date: "Bill date", number: "Bill no.", noun: "bill", total: "Balance due" },
  expense: { title: "Expense", who: "Payee", date: "Payment date", number: "Ref no.", noun: "expense", total: "Total paid" },
  credit: { title: "Vendor credit", who: "Vendor", date: "Credit date", number: "Credit no.", noun: "vendor credit", total: "Credit" },
  money_in: { title: "Money in", who: "Received from", date: "Date", number: "Ref no.", noun: "entry", total: "Total" },
};

/** "1,234.56" or "$12" → whole cents; at most 2 decimals; null if it isn't money */
export function moneyToCents(text: string): number | null {
  const t = text.replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d{0,2})?$/.test(t) && !/^-?\.\d{1,2}$/.test(t)) return null;
  const neg = t.startsWith("-");
  const [w, f = ""] = t.replace("-", "").split(".");
  const cents = Number(w || "0") * 100 + Number((f + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? (neg ? -cents : cents) : null;
}
const centsToDollars = (c: string | null) => (c == null ? "" : (Number(c) / 100).toFixed(2));
const validQty = (q: string) => /^-?\d*(\.\d{0,4})?$/.test(q.trim()) && q.trim() !== "" && q.trim() !== "-";
function itemCents(l: ItemLine): number | null {
  const rate = dollarsToCents(l.rate);
  if (!l.itemId || !validQty(l.qty) || rate == null) return null;
  try { return lineAmountCents(l.qty.trim(), rate); } catch { return null; }
}

/**
 * S30 bill, S32 expense / check / card charge, S33 vendor credit. Lines are categories (an account
 * and an amount: rent, fuel) or products you buy (qty × cost). On a phone each line stacks.
 */
export function PurchaseForm({ kind, data, presetVendorId, presetPayFrom, savedNotice, initial }: { kind: PurchaseKind; data: PurchaseFormData; presetVendorId: string | null; presetPayFrom?: string | null; savedNotice: string | null; initial?: PurchaseInitial }) {
  const ini = initial;
  const copy = COPY[kind];
  const moneyIn = kind === "money_in";
  // expenses and money in name anyone: a vendor, a customer; bills and credits need a vendor
  const anyone = kind === "expense" || moneyIn;
  const [vendors, setVendors] = React.useState(anyone ? data.payees : data.vendors);
  const [items, setItems] = React.useState(data.items);
  const [vendorId, setVendorId] = React.useState<string | null>(ini ? ini.vendorId : presetVendorId);
  const [termsId, setTermsId] = React.useState<string | null>(ini ? ini.termsId : (presetVendorId && data.vendorTerms[presetVendorId]) || data.defaultTermsId);
  const [txnDate, setTxnDate] = React.useState<string | null>(ini?.txnDate ?? data.today);
  const [dueTouched, setDueTouched] = React.useState(!!ini);
  const [dueDate, setDueDate] = React.useState<string | null>(ini?.dueDate ?? null);
  const [docNumber, setDocNumber] = React.useState(ini?.docNumber ?? "");
  const [payFrom, setPayFrom] = React.useState(ini?.payFromId ?? presetPayFrom ?? data.payFrom[0]?.id ?? "");
  const [asCheck, setAsCheck] = React.useState(ini?.asCheck ?? false);
  const [methodId, setMethodId] = React.useState(ini?.methodId ?? "");
  const [note, setNote] = React.useState(ini?.note ?? "");
  const [files, setFiles] = React.useState<FormFile[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [needsPassword, setNeedsPassword] = React.useState(false);
  const [closingPassword, setClosingPassword] = React.useState("");
  const nextKey = React.useRef(10);
  const [cats, setCats] = React.useState<CatLine[]>(ini ? (ini.cats.length ? ini.cats.map((c, i) => ({ key: 100 + i, accountId: c.accountId, description: c.description, amount: (c.amountCents / 100).toFixed(2) })) : []) : [{ key: 1, accountId: null, description: "", amount: "" }]);
  const [itemLines, setItemLines] = React.useState<ItemLine[]>(ini ? ini.items.map((l, i) => ({ key: 500 + i, itemId: l.itemId, description: l.description, qty: l.qty, rate: centsToDollars(l.rateCents) })) : []);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const [vendorDialog, setVendorDialog] = React.useState<string | null>(null);
  const [vendorError, setVendorError] = React.useState<string | null>(null);
  const [addingVendor, startAddingVendor] = React.useTransition();
  const [itemDialog, setItemDialog] = React.useState<{ key: number; name: string } | null>(null);
  const [itemCost, setItemCost] = React.useState("");
  const [itemAccount, setItemAccount] = React.useState(data.expenseAccounts[0]?.id ?? "");
  const [itemError, setItemError] = React.useState<{ message: string; field?: string } | null>(null);
  const [addingItem, startAddingItem] = React.useTransition();

  const payAcct = data.payFrom.find((a) => a.id === payFrom);
  const canCheck = !!payAcct && !payAcct.isCard && !payAcct.own;
  const term = data.terms.find((t) => t.id === termsId);
  const effectiveDue = dueTouched ? dueDate : txnDate && term ? dueDateFromTerms(txnDate, term) : txnDate;
  const catCents = cats.map((l) => (l.amount.trim() ? moneyToCents(l.amount) : null));
  const itemAmounts = itemLines.map(itemCents);
  const total = catCents.reduce<number>((s, a) => s + (a ?? 0), 0) + itemAmounts.reduce<number>((s, a) => s + (a ?? 0), 0);
  const itemOptions: ComboOption[] = items.map((i) => ({ value: i.id, label: i.name, hint: i.costCents ? formatMoney(Number(i.costCents)) : undefined }));

  const updCat = (key: number, p: Partial<CatLine>) => setCats((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const updItem = (key: number, p: Partial<ItemLine>) => setItemLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const addCat = () => setCats((ls) => [...ls, { key: nextKey.current++, accountId: null, description: "", amount: "" }]);
  const addItemLine = () => setItemLines((ls) => [...ls, { key: nextKey.current++, itemId: null, description: "", qty: "1", rate: "" }]);
  const pickItem = (key: number, id: string) => {
    const it = items.find((i) => i.id === id);
    updItem(key, { itemId: id, description: it?.description ?? "", rate: centsToDollars(it?.costCents ?? null) });
  };

  function chooseVendor(id: string | null) {
    setVendorId(id);
    if (kind === "bill" && id && data.vendorTerms[id]) { setTermsId(data.vendorTerms[id]); setDueTouched(false); }
  }

  function submit(then: "view" | "new") {
    setError(null);
    if (!anyone && !vendorId) return setError({ message: "Choose a vendor", field: "vendorId" });
    if (kind === "expense" && !payFrom) return setError({ message: "Choose the account you paid from", field: "paymentAccountId" });
    if (!txnDate) return setError({ message: `Enter the ${copy.date.toLowerCase()}`, field: "txnDate" });
    if (kind === "bill" && !effectiveDue) return setError({ message: "Enter the due date", field: "dueDate" });
    const lines: { kind: "category" | "item"; accountId?: string | null; itemId?: string | null; description?: string; amountCents?: number; qty?: string; rateCents?: string }[] = [];
    for (const [i, l] of cats.entries()) {
      if (!l.accountId && !l.amount.trim() && !l.description.trim()) continue;
      const c = catCents[i];
      if (!l.accountId) return setError({ message: `Category line ${i + 1}: choose a category`, field: "lines" });
      if (c == null || c === 0) return setError({ message: `Category line ${i + 1}: enter an amount like 42.50`, field: "lines" });
      lines.push({ kind: "category", accountId: l.accountId, description: l.description, amountCents: c });
    }
    for (const [i, l] of itemLines.entries()) {
      if (!l.itemId && !l.description.trim()) continue;
      if (itemAmounts[i] == null) return setError({ message: `Product line ${i + 1}: choose a product and enter a quantity and cost`, field: "lines" });
      lines.push({ kind: "item", itemId: l.itemId, description: l.description, qty: l.qty.trim(), rateCents: dollarsToCents(l.rate)! });
    }
    if (lines.length === 0) return setError({ message: "Add at least one line: a category and amount, or a product", field: "lines" });
    if (total <= 0) return setError({ message: "The total must be above zero", field: "lines" });
    const pw = needsPassword ? closingPassword : null;
    if (ini && ini.usedCents > 0 && total < ini.usedCents) return setError({ message: `${formatMoney(ini.usedCents)} has already been ${kind === "credit" ? "used against bills" : "paid"}, so the total can't go below that`, field: "lines" });
    if (uploading) return setError({ message: "A file is still uploading. Save once it’s done." });
    const fileIds = files.map((f) => f.id);
    start(async () => {
      let r: ActionResult | undefined;
      if (ini && moneyIn) {
        r = await saveMoneyInEdit(ini.id, { payeeId: vendorId, txnDate, refNo: docNumber.trim() || null, privateNote: note, lines: lines.map((l) => ({ kind: "category" as const, accountId: l.accountId!, description: l.description, amountCents: l.amountCents! })) }, pw, ini.version);
      } else if (ini) {
        const k = kind === "credit" ? "vendor_credit" : kind as "bill" | "expense";
        const input = kind === "bill" ? { vendorId, txnDate, dueDate: effectiveDue, termsId, docNumber: docNumber.trim() || null, privateNote: note, lines }
          : kind === "credit" ? { vendorId, txnDate, docNumber: docNumber.trim() || null, privateNote: note, lines }
          : { payeeId: vendorId, paymentAccountId: payFrom, txnDate, asCheck: asCheck && canCheck, paymentMethodId: methodId || null, refNo: docNumber.trim() || null, privateNote: note, lines };
        r = await updatePurchaseAction(ini.id, k, input, pw, ini.version);
      } else if (kind === "bill") r = await saveBill({ vendorId: vendorId!, txnDate, dueDate: effectiveDue!, termsId, docNumber: docNumber.trim() || null, privateNote: note, lines }, then, pw, fileIds);
      else if (kind === "credit") r = await saveVendorCredit({ vendorId: vendorId!, txnDate, docNumber: docNumber.trim() || null, privateNote: note, lines }, pw, fileIds);
      else r = await saveExpense({ payeeId: vendorId, paymentAccountId: payFrom, txnDate, asCheck: asCheck && canCheck, paymentMethodId: methodId || null, refNo: docNumber.trim() || null, privateNote: note, lines }, then, pw, fileIds);
      if (r && !r.ok) {
        if (r.field === "closingPassword") setNeedsPassword(true);
        setError({ message: r.message, field: r.field });
      }
    });
  }

  function createVendor() {
    setVendorError(null);
    startAddingVendor(async () => {
      const r = await addVendor(vendorDialog ?? "");
      if (!r.ok) return setVendorError(r.message);
      setVendors((vs) => [...vs, { value: r.data!.id, label: r.data!.label, group: anyone ? "Vendors" : undefined }]);
      chooseVendor(r.data!.id);
      setVendorDialog(null);
    });
  }

  function createItem() {
    if (!itemDialog) return;
    setItemError(null);
    const cost = itemCost.trim() === "" ? null : dollarsToCents(itemCost);
    if (itemCost.trim() !== "" && cost == null) return setItemError({ message: "Enter a cost like 12 or 12.50", field: "cost" });
    startAddingItem(async () => {
      const r = await addPurchaseItem({ name: itemDialog.name, costCents: cost, expenseAccountId: itemAccount });
      if (!r.ok) return setItemError({ message: r.message, field: r.field });
      const it = r.data!;
      setItems((xs) => [...xs, it]);
      updItem(itemDialog.key, { itemId: it.id, description: "", rate: centsToDollars(it.costCents) });
      setItemDialog(null);
      setItemCost("");
    });
  }

  const fe = (f: string) => (error?.field === f ? error.message : undefined);
  const bannerError = error && (!error.field || ["lines", "closingPassword", "bills"].includes(error.field));
  const vendorLabel = moneyIn ? "Received from" : kind === "expense" ? "Payee" : "Vendor";
  const payAcctLabel = moneyIn ? (payAcct?.isCard ? "Credited to" : "Deposited to") : "Paid from";

  return (
    <div className="flex min-h-[calc(100dvh-var(--ds-size-topbar))] flex-col">
      <FormShell
        title={ini?.title ?? copy.title}
        meta={docNumber ? `No. ${docNumber}` : ini ? "Editing" : "New"}
        balance={<><span className="text-xs text-muted">{copy.total}</span><div className="num text-xl font-bold" aria-live="polite">{formatMoney(Math.max(0, total))}</div></>}
        banner={
          bannerError ? <Banner tone="danger" title={`This ${copy.noun} wasn't saved`}>{error!.message}</Banner>
          : savedNotice ? <Banner tone="success" title={savedNotice} />
          : ini?.reconciled ? <Banner tone="info" title="This is reconciled">You can change its categories, payee and notes. Its date, amount and account stay as they were reconciled; to change those, undo the reconciliation first.</Banner>
          : ini?.fromBank ? <Banner tone="info" title="This came from your bank statement">You can change its categories, payee and notes. Its amount and account follow the bank line.</Banner>
          : ini && ini.usedCents > 0 ? <Banner tone="info" title={kind === "credit" ? "Part of this credit is used" : "This bill is partly paid"}>{formatMoney(ini.usedCents)} has already been {kind === "credit" ? "used against bills" : "paid"}, so the vendor stays and the total can’t go below that.</Banner>
          : undefined
        }
        footerLeft={<Link href={ini ? ini.viewHref ?? `/expenses/${kind === "bill" ? "bills" : kind === "credit" ? "vendor-credits" : "expenses"}/${ini.id}` : "/expenses"} className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={
          <>
            {kind !== "credit" && !ini && <Button variant="secondary" onClick={() => submit("new")} disabled={pending}>Save and new</Button>}
            <Button onClick={() => submit("view")} loading={pending}>{ini ? "Save changes" : "Save"}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={vendorLabel} required={!anyone} error={fe("vendorId") ?? fe("payeeId")} help={moneyIn ? "Optional. Who it came from." : kind === "expense" ? "Optional. Who you paid." : undefined}>
              <Combobox
                label={vendorLabel}
                options={vendors}
                value={vendorId}
                onChange={chooseVendor}
                placeholder={anyone ? "Choose a name" : "Choose a vendor"}
                addNewLabel="Add vendor"
                onAddNew={(typed) => { setVendorError(null); setVendorDialog(typed); }}
                disabled={!anyone && !!ini && ini.usedCents > 0}
              />
            </Field>
            {moneyIn && (
              <Field label={payAcctLabel} help="Set by the bank line">
                <Select value={payFrom} disabled onChange={() => {}}>
                  {data.payFrom.filter((a) => a.id === payFrom).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </Field>
            )}
            {kind === "expense" && (
              <>
                <Field label="Paid from" required error={fe("paymentAccountId")} help={payFromHelp(payAcct)}>
                  <Select value={payFrom} onChange={(e) => setPayFrom(e.target.value)} disabled={!!ini && (ini.fromBank || ini.reconciled)}>
                    {data.payFrom.length === 0 && <option value="">No bank or card accounts yet</option>}
                    {data.payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isCard ? " (card)" : ""}</option>)}
                  </Select>
                </Field>
                <Field label="Payment method">
                  <Select value={methodId} onChange={(e) => setMethodId(e.target.value)}>
                    <option value="">Not recorded</option>
                    {data.paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                </Field>
              </>
            )}
            {kind === "bill" && (
              <Field label="Terms">
                <Select value={termsId ?? ""} onChange={(e) => { setTermsId(e.target.value || null); setDueTouched(false); }}>
                  <option value="">None</option>
                  {data.terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label={copy.date} required error={fe("txnDate")}><DatePicker value={txnDate} onChange={setTxnDate} disabled={!!ini?.reconciled} /></Field>
            {kind === "bill" && (
              <Field label="Due date" required error={fe("dueDate")} help={dueTouched ? undefined : "Set by the terms"}>
                <DatePicker value={effectiveDue ?? null} onChange={(v) => { setDueTouched(true); setDueDate(v); }} />
              </Field>
            )}
            <Field label={kind === "expense" && asCheck && canCheck ? "Check no." : copy.number} error={fe("docNumber") ?? fe("refNo")} help={kind === "bill" ? "The number on the vendor's bill" : undefined}>
              <Input value={docNumber} onChange={(e) => setDocNumber(e.target.value)} maxLength={40} />
            </Field>
            {kind === "expense" && canCheck && (
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <Checkbox checked={asCheck} onCheckedChange={(c) => setAsCheck(c === true)} />
                Paid by check
              </label>
            )}
          </div>

          <section aria-labelledby="cat-h" className="flex flex-col gap-2">
            <h2 id="cat-h" className="text-base font-semibold">Category details</h2>
            <div className="rounded-lg border border-border">
              <div aria-hidden className="hidden grid-cols-[2rem_minmax(0,1.2fr)_minmax(0,1.5fr)_9rem_2.5rem] gap-3 border-b border-border bg-surface px-3 py-2 text-xs font-semibold text-muted uppercase md:grid">
                <span>#</span><span>Category</span><span>Description</span><span className="text-right">Amount</span><span />
              </div>
              <ol className="divide-y divide-border">
                {cats.map((l, i) => (
                  <li key={l.key} className="grid grid-cols-[2rem_minmax(0,1fr)_2.5rem] items-start gap-3 p-3 md:grid-cols-[2rem_minmax(0,1.2fr)_minmax(0,1.5fr)_9rem_2.5rem] md:items-center">
                    <span className="num pt-2 text-sm text-muted md:pt-0">{i + 1}</span>
                    <div className="flex min-w-0 flex-col gap-2 md:contents">
                      <Combobox label={`Category line ${i + 1}`} options={data.categories} value={l.accountId} onChange={(v) => updCat(l.key, { accountId: v })} placeholder="Choose a category" />
                      <Input aria-label={`Category line ${i + 1} description`} placeholder="What it was for" value={l.description} onChange={(e) => updCat(l.key, { description: e.target.value })} maxLength={4000} />
                      <Input aria-label={`Category line ${i + 1} amount`} inputMode="decimal" className="num text-right" placeholder="0.00" value={l.amount} aria-invalid={l.amount.trim() !== "" && catCents[i] == null ? true : undefined} onChange={(e) => updCat(l.key, { amount: e.target.value })} />
                    </div>
                    <IconButton label={`Remove category line ${i + 1}`} icon={<Trash2 />} onClick={() => setCats((ls) => (ls.length === 1 ? [{ ...ls[0], accountId: null, description: "", amount: "" }] : ls.filter((x) => x.key !== l.key)))} />
                  </li>
                ))}
              </ol>
              <div className="border-t border-border p-3"><Button variant="secondary" size="sm" onClick={addCat}><Plus aria-hidden className="size-4" />Add category line</Button></div>
            </div>
          </section>

          {!moneyIn && <section aria-labelledby="item-h" className="flex flex-col gap-2">
            <h2 id="item-h" className="text-base font-semibold">Product details</h2>
            {itemLines.length === 0 ? (
              <div><Button variant="secondary" size="sm" onClick={addItemLine}><Plus aria-hidden className="size-4" />Add a product you bought</Button></div>
            ) : (
              <div className="rounded-lg border border-border">
                <div aria-hidden className="hidden grid-cols-[2rem_minmax(0,1.2fr)_minmax(0,1.2fr)_5rem_7rem_7rem_2.5rem] gap-3 border-b border-border bg-surface px-3 py-2 text-xs font-semibold text-muted uppercase md:grid">
                  <span>#</span><span>Product</span><span>Description</span><span className="text-right">Qty</span><span className="text-right">Cost</span><span className="text-right">Amount</span><span />
                </div>
                <ol className="divide-y divide-border">
                  {itemLines.map((l, i) => (
                    <li key={l.key} className="grid grid-cols-[2rem_minmax(0,1fr)_2.5rem] items-start gap-3 p-3 md:grid-cols-[2rem_minmax(0,1.2fr)_minmax(0,1.2fr)_5rem_7rem_7rem_2.5rem] md:items-center">
                      <span className="num pt-2 text-sm text-muted md:pt-0">{i + 1}</span>
                      <div className="flex min-w-0 flex-col gap-2 md:contents">
                        <Combobox label={`Product line ${i + 1}`} options={itemOptions} value={l.itemId} onChange={(v) => pickItem(l.key, v)} placeholder="Choose" addNewLabel="Add product" onAddNew={(typed) => { setItemError(null); setItemDialog({ key: l.key, name: typed }); }} />
                        <Input aria-label={`Product line ${i + 1} description`} value={l.description} onChange={(e) => updItem(l.key, { description: e.target.value })} maxLength={4000} />
                        <div className="grid grid-cols-3 gap-2 md:contents">
                          <Input aria-label={`Product line ${i + 1} quantity`} inputMode="decimal" className="num text-right" value={l.qty} aria-invalid={l.qty !== "" && !validQty(l.qty) ? true : undefined} onChange={(e) => updItem(l.key, { qty: e.target.value })} />
                          <Input aria-label={`Product line ${i + 1} cost`} inputMode="decimal" className="num text-right" placeholder="0.00" value={l.rate} onChange={(e) => updItem(l.key, { rate: e.target.value })} />
                          <span className="num self-center text-right text-sm">{itemAmounts[i] == null ? <span className="text-muted">—</span> : <Amount cents={itemAmounts[i]!} />}</span>
                        </div>
                      </div>
                      <IconButton label={`Remove product line ${i + 1}`} icon={<Trash2 />} onClick={() => setItemLines((ls) => ls.filter((x) => x.key !== l.key))} />
                    </li>
                  ))}
                </ol>
                <div className="border-t border-border p-3"><Button variant="secondary" size="sm" onClick={addItemLine}><Plus aria-hidden className="size-4" />Add product line</Button></div>
              </div>
            )}
          </section>}

          <div className="flex items-baseline justify-end gap-6" aria-live="polite">
            <span className="text-sm text-muted">Total</span>
            <span className="num text-lg font-bold">{formatMoney(total)}</span>
          </div>

          <Field label="Memo" help="Only people in your books see this" className="max-w-2xl">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} rows={2} />
          </Field>
          {ini
            ? <p className="text-sm text-muted">Its attached files stay as they are; add or remove them on its page.</p>
            : <FormFiles files={files} onChange={setFiles} onBusyChange={setUploading} hint="The receipt or bill: PDF, photos or spreadsheets, up to 25 MB each. Attached when you save." />}
          {needsPassword && (
            <Field label="Closing password" error={fe("closingPassword")} className="max-w-xs" help="The date is on or before your closing date">
              <Input type="password" autoComplete="off" value={closingPassword} onChange={(e) => setClosingPassword(e.target.value)} />
            </Field>
          )}
        </div>
      </FormShell>

      <Dialog open={vendorDialog != null} onOpenChange={(o) => !o && setVendorDialog(null)}>
        <DialogContent
          title="Add a vendor"
          description="You can fill in their address, terms and 1099 details later."
          footer={<><Button variant="secondary" onClick={() => setVendorDialog(null)}>Cancel</Button><Button onClick={createVendor} loading={addingVendor}>Add vendor</Button></>}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); createVendor(); }}>
            <Field label="Display name" required error={vendorError ?? undefined}>
              <Input value={vendorDialog ?? ""} onChange={(e) => setVendorDialog(e.target.value)} autoFocus maxLength={200} />
            </Field>
            <button type="submit" hidden />
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={itemDialog != null} onOpenChange={(o) => !o && setItemDialog(null)}>
        <DialogContent
          title="Add a product you buy"
          description="Saved for next time. Its cost fills in new lines."
          footer={<><Button variant="secondary" onClick={() => setItemDialog(null)}>Cancel</Button><Button onClick={createItem} loading={addingItem}>Add</Button></>}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); createItem(); }}>
            {itemError && !["name", "cost", "expenseAccountId"].includes(itemError.field ?? "") && <Banner tone="danger" title="Not added">{itemError.message}</Banner>}
            <Field label="Name" required error={itemError?.field === "name" ? itemError.message : undefined}>
              <Input value={itemDialog?.name ?? ""} onChange={(e) => setItemDialog((d) => d && { ...d, name: e.target.value })} autoFocus maxLength={100} />
            </Field>
            <Field label="Cost" help="Optional" error={itemError?.field === "cost" ? itemError.message : undefined}>
              <Input inputMode="decimal" className="num text-right" placeholder="0.00" value={itemCost} onChange={(e) => setItemCost(e.target.value)} />
            </Field>
            <Field label="Expense account" error={itemError?.field === "expenseAccountId" ? itemError.message : undefined}>
              <Select value={itemAccount} onChange={(e) => setItemAccount(e.target.value)}>
                {data.expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </Field>
            <button type="submit" hidden />
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
