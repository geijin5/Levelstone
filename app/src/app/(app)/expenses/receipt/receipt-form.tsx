"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, FileText, RotateCcw } from "lucide-react";
import { Banner, Button, Combobox, Field, Input, Select, buttonStyles, formatMoney } from "@/components/ui";
import { sendFile } from "@/components/app/upload";
import { deleteAttachmentAction } from "@/components/app/attachment-actions";
import type { PurchaseFormData } from "../purchase-form";
import { moneyToCents } from "../purchase-form";
import { saveReceiptExpense } from "./actions";

type Photo = { id: string; name: string; url: string | null };

/**
 * Snap a receipt: the phone's camera opens straight away (capture="environment"); the photo uploads
 * while the rest is filled in, and saving makes an expense with it attached. A PDF works too.
 */
export function ReceiptForm({ data, saved }: { data: PurchaseFormData; saved: boolean }) {
  const router = useRouter();
  const input = React.useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = React.useState<Photo | null>(null);
  const [upload, setUpload] = React.useState<string | null>(null);
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState(data.today);
  const [vendor, setVendor] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState<string | null>(null);
  const [payFrom, setPayFrom] = React.useState(data.payFrom[0]?.id ?? "");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setError(null);
    if (photo) void deleteAttachmentAction(photo.id);
    setPhoto(null);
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
      {fe("photo") && <p className="text-sm text-danger">{fe("photo")}</p>}

      <Field label="Total" required error={fe("amount")}>
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className="num text-lg" />
      </Field>
      <Field label="Date" required><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="num" /></Field>
      <Field label="What was it for?" required error={fe("category")}>
        <Combobox label="What was it for?" options={data.categories} value={category} onChange={setCategory} placeholder="Choose a category, e.g. Propane" />
      </Field>
      <Field label="Paid from" required error={fe("payFrom")} help={acct ? `Balance ${formatMoney(acct.balanceCents)}${acct.isCard ? " owed" : ""}` : undefined}>
        <Select value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
          {data.payFrom.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </Field>
      <Field label="Vendor (optional)">
        <Combobox label="Vendor (optional)" options={data.payees} value={vendor} onChange={setVendor} placeholder="Who you paid" />
      </Field>
      <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} /></Field>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={() => save("new")} loading={pending} disabled={!!upload} className="h-12 text-base">Save and snap another</Button>
        <Button variant="secondary" onClick={() => save("view")} disabled={pending || !!upload} className="h-12">Save and view</Button>
      </div>
      <p className="text-xs text-muted">Need more than one category, a check number or a bill to pay later? Use the <Link className="text-accent underline underline-offset-2" href="/expenses/expenses/new">full expense form</Link>.</p>
      <Link href="/expenses" className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
    </div>
  );
}
