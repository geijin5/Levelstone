"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, FileText, RotateCcw } from "lucide-react";
import { Banner, Button, Combobox, Field, Input, Select, buttonStyles, useToast } from "@/components/ui";
import { sendFile } from "@/components/app/upload";
import { deleteAttachmentAction } from "@/components/app/attachment-actions";
import { forReading } from "@/lib/receipts/shrink";
import type { ReceiptSuggestion } from "@/lib/receipts/suggest";
import type { PurchaseFormData } from "../purchase-form";
import { moneyToCents, payFromHelp } from "../purchase-form";
import { ReceiptMatches, useReceiptMatches } from "../receipt-matches";
import { attachReceiptAction, saveReceiptExpense } from "./actions";

type Reading = { state: "reading" } | { state: "done"; filled: string[]; note: string | null } | { state: "failed"; message: string };
type Photo = { id: string; name: string; url: string | null };

/**
 * Snap a receipt: the phone's camera opens straight away (capture="environment"); the photo uploads
 * while the rest is filled in, and saving makes an expense with it attached. A PDF works too.
 */
export function ReceiptForm({ data, saved, presetPayFrom, canRead }: { data: PurchaseFormData; saved: boolean; presetPayFrom: string | null; /** the server can read receipts */ canRead: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const input = React.useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = React.useState<Photo | null>(null);
  const [upload, setUpload] = React.useState<string | null>(null);
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState(data.today);
  const [vendor, setVendor] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState<string | null>(null);
  const [payFrom, setPayFrom] = React.useState(presetPayFrom ?? data.payFrom[0]?.id ?? "");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();

  const [reading, setReading] = React.useState<Reading | null>(null);
  // a photo retaken while the last one is being read: only the newest answer counts
  const readNo = React.useRef(0);
  // never overwrite something the person typed or chose
  const touched = React.useRef(new Set<string>());
  const touch = (f: string) => touched.current.add(f);

  async function read(f: File) {
    const n = ++readNo.current;
    setReading({ state: "reading" });
    const fail = (message: string) => { if (n === readNo.current) setReading({ state: "failed", message }); };
    const blob = await forReading(f);
    if (!blob) return fail("This photo can’t be read automatically. Fill it in yourself.");
    let s: ReceiptSuggestion;
    try {
      const r = await fetch("/api/receipts/read", { method: "POST", redirect: "manual", headers: { "Content-Type": blob.type }, body: blob });
      if (!r.ok) return fail(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn’t read it just now. Fill it in yourself.");
      s = (await r.json()) as ReceiptSuggestion;
    } catch {
      return fail("Couldn’t read it just now. Fill it in yourself.");
    }
    if (n !== readNo.current) return;
    const filled: string[] = [], t = touched.current;
    if (s.totalCents && !t.has("amount")) { setAmount((s.totalCents / 100).toFixed(2)); filled.push("total"); }
    if (s.date && !t.has("date")) { setDate(s.date); filled.push("date"); }
    if (s.vendor && !t.has("vendor") && data.payees.some((p) => p.value === s.vendor!.id)) { setVendor(s.vendor.id); filled.push("vendor"); }
    else if (s.merchant && !s.vendor && !t.has("note")) { setNote(s.merchant); filled.push("note"); }
    if (s.categoryId && !t.has("category") && data.categories.some((c) => c.value === s.categoryId)) { setCategory(s.categoryId); filled.push("category"); }
    setReading({ state: "done", filled, note: s.note });
  }

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setError(null);
    if (photo) void deleteAttachmentAction(photo.id);
    setPhoto(null);
    if (canRead) {
      // what the last photo filled in belongs to the last photo
      const t = touched.current;
      if (!t.has("amount")) setAmount("");
      if (!t.has("date")) setDate(data.today);
      if (!t.has("vendor")) setVendor(null);
      if (!t.has("category")) setCategory(null);
      if (!t.has("note")) setNote("");
      void read(f);
    }
    setUpload("Uploading…");
    const r = await sendFile(f, null, (p) => setUpload(`Uploading… ${Math.round(p * 100)}%`));
    if (r.error != null) { setUpload(null); setError({ message: r.error, field: "photo" }); return; }
    setPhoto({ id: r.id, name: f.name, url: f.type.startsWith("image/") ? URL.createObjectURL(f) : null });
    setUpload(null);
  }
  React.useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);

  function save(then: "view" | "new") {
    setError(null);
    const cents = moneyToCents(amount);
    if (!cents || cents <= 0) return setError({ message: "Enter the total from the receipt", field: "amount" });
    if (!category) return setError({ message: "Choose what it was for", field: "category" });
    if (!payFrom) return setError({ message: "Choose the account you paid from", field: "payFrom" });
    start(async () => {
      const r = await saveReceiptExpense({
        payeeId: vendor, paymentAccountId: payFrom, txnDate: date, privateNote: note || null,
        lines: [{ kind: "category", accountId: category, description: note, amountCents: cents }],
      }, photo ? [photo.id] : [], then);
      if (r && !r.ok) setError({ message: r.message, field: r.field });
      else router.refresh();
    });
  }
  const matches = useReceiptMatches({ amountCents: moneyToCents(amount), date, vendorId: vendor });
  function attach(id: string) {
    setError(null);
    if (!photo) return setError({ message: "Take a photo of the receipt first", field: "photo" });
    start(async () => {
      const r = await attachReceiptAction(id, [photo.id]);
      if (r && !r.ok) setError({ message: r.message, field: r.field });
      else toast({ tone: "success", title: "Receipt attached" });
    });
  }
  const fe = (f: string) => (error?.field === f ? error.message : undefined);
  const acct = data.payFrom.find((a) => a.id === payFrom);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5">
      {saved && <Banner tone="success" title="Expense saved, with the receipt attached">Snap the next one, or <Link href="/expenses" className="underline">see your expenses</Link>.</Banner>}
      {error && !["amount", "category", "payFrom"].includes(error.field ?? "") && <Banner tone="danger" title="Not saved">{error.message}</Banner>}

      <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" className="sr-only" aria-label="Receipt photo" onChange={onPick} tabIndex={-1} />
      {photo ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-surface p-3">
          {photo.url
            // eslint-disable-next-line @next/next/no-img-element -- a local preview of the photo just taken
            ? <img src={photo.url} alt="The receipt you took" className="max-h-72 rounded-md object-contain" />
            : <p className="flex items-center gap-2 text-sm"><FileText aria-hidden className="size-4" />{photo.name}</p>}
          <Button variant="ghost" size="sm" onClick={() => input.current?.click()}><RotateCcw aria-hidden className="size-4" />Retake</Button>
        </div>
      ) : (
        <button type="button" onClick={() => input.current?.click()} disabled={!!upload}
          className="flex h-44 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border-strong bg-surface text-base font-semibold text-fg hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-accent">
          <Camera aria-hidden className="size-8" />
          {upload ?? "Take a photo of the receipt"}
          {!upload && <span className="text-xs font-normal text-muted">or choose a photo or PDF</span>}
        </button>
      )}
      <div aria-live="polite" className="empty:hidden">
        {reading?.state === "reading" && <p className="text-sm text-muted">Reading the receipt…</p>}
        {reading?.state === "failed" && <p className="text-sm text-muted">{reading.message}</p>}
        {reading?.state === "done" && (reading.filled.length > 0
          ? <Banner tone="info" title="Filled in from the receipt">Check the {reading.filled.join(", ")} before you save.{reading.note && ` ${reading.note}`}</Banner>
          : <p className="text-sm text-muted">{reading.note ?? "Nothing on it was clear enough to fill in."}</p>)}
      </div>
      {fe("photo") && <p className="text-sm text-danger">{fe("photo")}</p>}

      <Field label="Total" required error={fe("amount")}>
        <Input inputMode="decimal" value={amount} onChange={(e) => { touch("amount"); setAmount(e.target.value); }} placeholder="0.00" className="num text-lg" />
      </Field>
      <Field label="Date" required><Input type="date" value={date} onChange={(e) => { touch("date"); setDate(e.target.value); }} className="num" /></Field>
      <ReceiptMatches matches={matches} busy={pending || !!upload} onUse={(m) => attach(m.id)} />
      <Field label="What was it for?" required error={fe("category")}>
        <Combobox label="What was it for?" options={data.categories} value={category} onChange={(v) => { touch("category"); setCategory(v); }} placeholder="Choose a category, e.g. Propane" />
      </Field>
      <Field label="Paid from" required error={fe("payFrom")} help={payFromHelp(acct)}>
        <Select value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
          {data.payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </Field>
      <Field label="Vendor (optional)">
        <Combobox label="Vendor (optional)" options={data.payees} value={vendor} onChange={(v) => { touch("vendor"); setVendor(v); }} placeholder="Who you paid" />
      </Field>
      <Field label="Note (optional)"><Input value={note} onChange={(e) => { touch("note"); setNote(e.target.value); }} maxLength={4000} /></Field>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={() => save("new")} loading={pending} disabled={!!upload} className="h-12 text-base">Save and snap another</Button>
        <Button variant="secondary" onClick={() => save("view")} disabled={pending || !!upload} className="h-12">Save and view</Button>
      </div>
      {canRead && <p className="text-xs text-muted">To fill this in for you, the photo is sent to Anthropic’s Claude to be read.</p>}
      <p className="text-xs text-muted">Need more than one category, a check number or a bill to pay later? Use the <Link className="text-accent underline underline-offset-2" href="/expenses/expenses/new">full expense form</Link>.</p>
      <Link href="/expenses" className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
    </div>
  );
}
