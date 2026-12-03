"use client";
import * as React from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import {
  Amount, Banner, Button, Combobox, DatePicker, Dialog, DialogContent, Field, FormShell, IconButton, Input, Select,
  Table, TBody, Td, Th, THead, Tr, Textarea, buttonStyles, formatMoney, type ComboOption,
} from "@/components/ui";
import { dueDateFromTerms, lineAmountCents } from "@/lib/ledger/post";
import { addCustomer, addItem, saveInvoice, type ActionResult } from "../../actions";

export type ItemOption = { id: string; name: string; description: string | null; priceCents: string | null };
export type TermOption = { id: string; name: string; dueDays: number | null; dayOfMonthDue: number | null };

type Line = { key: number; itemId: string | null; description: string; qty: string; rate: string };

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
  customers: initialCustomers,
  items: initialItems,
  incomeAccounts,
  terms,
  today,
  defaultTermsId,
  presetCustomerId,
  savedNotice,
}: {
  customers: ComboOption[];
  items: ItemOption[];
  incomeAccounts: { id: string; name: string }[];
  terms: TermOption[];
  today: string;
  defaultTermsId: string | null;
  presetCustomerId: string | null;
  savedNotice: string | null;
}) {
  const [customers, setCustomers] = React.useState(initialCustomers);
  const [items, setItems] = React.useState(initialItems);
  const [itemDialog, setItemDialog] = React.useState<{ lineKey: number; name: string } | null>(null);
  const [itemRate, setItemRate] = React.useState("");
  const [itemAccount, setItemAccount] = React.useState(incomeAccounts[0]?.id ?? "");
  const [itemError, setItemError] = React.useState<string | null>(null);
  const [addingItem, startAddingItem] = React.useTransition();
  const [customerId, setCustomerId] = React.useState<string | null>(presetCustomerId);
  const [termsId, setTermsId] = React.useState<string | null>(defaultTermsId);
  const [txnDate, setTxnDate] = React.useState<string | null>(today);
  const [dueTouched, setDueTouched] = React.useState(false);
  const [dueDate, setDueDate] = React.useState<string | null>(null);
  const [docNumber, setDocNumber] = React.useState("");
  const [memo, setMemo] = React.useState("");
  const [note, setNote] = React.useState("");
  const nextKey = React.useRef(2);
  const [lines, setLines] = React.useState<Line[]>([{ key: 1, itemId: null, description: "", qty: "1", rate: "" }]);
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
  const total = amounts.reduce<number>((s, a) => s + (a ?? 0), 0);
  const itemOptions: ComboOption[] = items.map((i) => ({ value: i.id, label: i.name, hint: i.priceCents ? formatMoney(Number(i.priceCents)) : undefined }));

  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickItem = (key: number, itemId: string) => {
    const it = items.find((i) => i.id === itemId);
    update(key, { itemId, description: it?.description ?? "", rate: centsToDollars(it?.priceCents ?? null) });
  };
  const addLine = () => setLines((ls) => [...ls, { key: nextKey.current++, itemId: null, description: "", qty: "1", rate: "" }]);
  const removeLine = (key: number) => setLines((ls) => (ls.length === 1 ? ls : ls.filter((l) => l.key !== key)));

  function submit(then: "view" | "new") {
    setError(null);
    if (!customerId) return setError({ message: "Choose a customer", field: "customerId" });
    if (!txnDate || !effectiveDue) return setError({ message: "Enter the invoice date and due date", field: "txnDate" });
    const used = lines.filter((l) => l.itemId || l.description.trim());
    const bad = used.findIndex((l) => lineCents(l) == null);
    if (used.length === 0) return setError({ message: "Add at least one line with a product or service" });
    if (bad >= 0) return setError({ message: `Line ${lines.indexOf(used[bad]) + 1}: choose a product or service and enter a quantity and rate` });
    startTransition(async () => {
      const r: ActionResult | undefined = await saveInvoice(
        {
          customerId,
          txnDate,
          dueDate: effectiveDue,
          termsId,
          docNumber: docNumber.trim() || null,
          customerMemo: memo || null,
          privateNote: note || null,
          lines: used.map((l) => ({ itemId: l.itemId, description: l.description, qty: l.qty.trim(), rateCents: dollarsToCents(l.rate)! })),
        },
        then,
      );
      if (r && !r.ok) setError({ message: r.message, field: r.field });
    });
  }

  function createCustomer() {
    setAddError(null);
    startAdding(async () => {
      const r = await addCustomer({ displayName: newName, email: newEmail });
      if (!r.ok) return setAddError(r.message);
      setCustomers((cs) => [...cs, { value: r.data!.id, label: r.data!.label }].sort((a, b) => a.label.localeCompare(b.label)));
      setCustomerId(r.data!.id);
      setAddOpen(false);
      setNewName("");
      setNewEmail("");
    });
  }

  function createItem() {
    if (!itemDialog) return;
    setItemError(null);
    const rate = itemRate.trim() === "" ? null : dollarsToCents(itemRate);
    if (itemRate.trim() !== "" && rate == null) return setItemError("Enter a price like 125 or 125.50");
    startAddingItem(async () => {
      const r = await addItem({ name: itemDialog.name, rateCents: rate, incomeAccountId: itemAccount });
      if (!r.ok) return setItemError(r.message);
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
        title="Invoice"
        meta={docNumber ? `No. ${docNumber}` : "New"}
        balance={<><span className="text-xs text-muted">Balance due</span><div className="num text-xl font-bold">{formatMoney(total)}</div></>}
        banner={
          error && !error.field ? <Banner tone="danger" title="This invoice wasn't saved">{error.message}</Banner>
          : savedNotice ? <Banner tone="success" title={savedNotice} />
          : undefined
        }
        footerLeft={<Link href="/sales" className={buttonStyles({ variant: "secondary" })}>Cancel</Link>}
        footerRight={
          <>
            <Button variant="secondary" onClick={() => submit("new")} disabled={pending}>Save and new</Button>
            <Button onClick={() => submit("view")} loading={pending}>Save</Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Customer" required error={fieldError("customerId")}>
              <Combobox
                label="Customer"
                options={customers}
                value={customerId}
                onChange={setCustomerId}
                placeholder="Choose a customer"
                addNewLabel="Add customer"
                onAddNew={(typed) => { setNewName(typed); setAddOpen(true); }}
              />
            </Field>
            <Field label="Terms">
              <Select value={termsId ?? ""} onChange={(e) => { setTermsId(e.target.value || null); setDueTouched(false); }}>
                <option value="">None</option>
                {terms.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
            <Field label="Invoice date" required error={fieldError("txnDate")}>
              <DatePicker value={txnDate} onChange={setTxnDate} />
            </Field>
            <Field label="Due date" required error={fieldError("dueDate")} help={dueTouched ? undefined : "Set by the terms"}>
              <DatePicker value={effectiveDue ?? null} onChange={(v) => { setDueTouched(true); setDueDate(v); }} />
            </Field>
            <Field label="Invoice number" help="Leave blank for the next number" error={fieldError("docNumber")}>
              <Input value={docNumber} onChange={(e) => setDocNumber(e.target.value)} maxLength={21} />
            </Field>
          </div>

          <div className="rounded-lg border border-border bg-bg">
            <Table>
              <THead>
                <tr>
                  <Th className="w-10">#</Th>
                  <Th className="min-w-56">Product or service</Th>
                  <Th className="min-w-56">Description</Th>
                  <Th numeric className="w-24">Qty</Th>
                  <Th numeric className="w-36">Rate</Th>
                  <Th numeric className="w-32">Amount</Th>
                  <Th className="w-12"><span className="sr-only">Remove</span></Th>
                </tr>
              </THead>
              <TBody>
                {lines.map((l, i) => {
                  const a = amounts[i];
                  const n = i + 1;
                  return (
                    <Tr key={l.key}>
                      <Td className="num text-muted">{n}</Td>
                      <Td>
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
                      <Td><Input aria-label={`Line ${n} description`} value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} /></Td>
                      <Td numeric>
                        <Input aria-label={`Line ${n} quantity`} inputMode="decimal" className="num text-right" value={l.qty} aria-invalid={l.qty !== "" && !validQty(l.qty) ? true : undefined} onChange={(e) => update(l.key, { qty: e.target.value })} />
                      </Td>
                      <Td numeric>
                        <Input aria-label={`Line ${n} rate`} inputMode="decimal" className="num text-right" placeholder="0.00" value={l.rate} aria-invalid={l.rate !== "" && dollarsToCents(l.rate) == null ? true : undefined} onChange={(e) => update(l.key, { rate: e.target.value })} />
                      </Td>
                      <Td numeric>{a == null ? <span className="text-muted">—</span> : <Amount cents={a} />}</Td>
                      <Td>
                        <IconButton label={`Remove line ${n}`} icon={<Trash2 />} onClick={() => removeLine(l.key)} disabled={lines.length === 1} />
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
            <div className="flex items-center justify-between gap-4 border-t border-border p-3">
              <Button variant="secondary" size="sm" onClick={addLine}><Plus aria-hidden className="size-4" />Add line</Button>
              <div className="flex items-baseline gap-6 pr-14" aria-live="polite">
                <span className="text-sm text-muted">Total</span>
                <span className="num text-lg font-bold">{formatMoney(total)}</span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="Message on the invoice" help="Your customer sees this">
              <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={1000} />
            </Field>
            <Field label="Internal note" help="Only people in your books see this">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
            </Field>
          </div>
        </div>
      </FormShell>

      <Dialog open={itemDialog != null} onOpenChange={(o) => !o && setItemDialog(null)}>
        <DialogContent
          title="Add a product or service"
          description="Saved for next time. You can add more detail later."
          footer={<><Button variant="secondary" onClick={() => setItemDialog(null)}>Cancel</Button><Button onClick={createItem} loading={addingItem}>Add</Button></>}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); createItem(); }}>
            <Field label="Name" required error={itemError ?? undefined}>
              <Input value={itemDialog?.name ?? ""} onChange={(e) => setItemDialog((d) => d && { ...d, name: e.target.value })} autoFocus maxLength={100} />
            </Field>
            <Field label="Price" help="Optional. Fills in the rate on new lines.">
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
