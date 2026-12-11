"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Link2, Trash2 } from "lucide-react";
import { Amount, Banner, ConfirmDialog, Dialog, DialogContent, Field, FileDrop, IconButton, Input, formatDate, useToast } from "@/components/ui";
import { uploadFile } from "@/components/app/attachment-panel";
import { deleteAttachmentAction, findTransactionsAction, linkAttachmentAction } from "@/components/app/attachment-actions";
import type { SearchHit } from "@/lib/services/search";

export function UploadUnlinked({ accept }: { accept: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<string[]>([]);
  async function onFiles(ok: File[], bad: { file: File; reason: string }[]) {
    const errs = bad.map((b) => `${b.file.name}: ${b.reason}`);
    for (const f of ok) {
      setBusy(`Uploading ${f.name}…`);
      const e = await uploadFile(f, null);
      if (e) errs.push(`${f.name}: ${e}`);
    }
    setBusy(null);
    setErrors(errs);
    router.refresh();
  }
  return (
    <div className="flex flex-col gap-2">
      <FileDrop accept={accept} multiple onFiles={onFiles} label="Drop receipts here, or browse" hint="PDF, photos or spreadsheets, up to 25 MB each. Attach them to a transaction later." />
      <p role="status" aria-live="polite" className="text-sm text-muted">{busy}</p>
      {errors.length > 0 && <Banner tone="danger" title="Some files weren't uploaded">{errors.map((e) => <span key={e} className="block wrap-anywhere">{e}</span>)}</Banner>}
    </div>
  );
}

export function DeleteAttachment({ id, name, linked }: { id: string; name: string; linked: number }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  return (
    <>
      <IconButton label={`Delete ${name}`} icon={<Trash2 />} onClick={() => setOpen(true)} />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        destructive
        loading={pending}
        title={`Delete ${name}?`}
        confirmLabel="Delete it"
        body={<p>{linked ? `It's removed from the ${linked === 1 ? "transaction" : `${linked} transactions`} it's attached to, and deleted for good.` : "It's deleted for good."}</p>}
        onConfirm={() =>
          start(async () => {
            const r = await deleteAttachmentAction(id);
            setOpen(false);
            if (!r.ok) return toast({ tone: "danger", title: "Not deleted", description: r.message });
            toast({ tone: "success", title: `${name} deleted` });
            router.refresh();
          })
        }
      />
    </>
  );
}

/** attach a loose file: search for the transaction by name, number, memo or amount */
export function AttachTo({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [found, setFound] = React.useState<{ hits: SearchHit[]; more: boolean } | null>(null);
  const [error, setError] = React.useState<string | undefined>();
  const [searching, startSearch] = React.useTransition();
  const [saving, startSave] = React.useTransition();
  React.useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => startSearch(async () => {
      const r = await findTransactionsAction(q);
      if (!r.ok) return setError(r.message);
      setError(undefined);
      setFound(r.data ?? null);
    }), 250);
    return () => clearTimeout(t);
  }, [q, open]);
  const attach = (h: SearchHit) => startSave(async () => {
    const r = await linkAttachmentAction(id, h.id);
    if (!r.ok) return setError(r.message);
    setOpen(false);
    toast({ tone: "success", title: `${name} attached to ${h.title}` });
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setQ(""); setFound(null); setError(undefined); } }}>
      <IconButton label={`Attach ${name} to a transaction`} icon={<Link2 />} onClick={() => setOpen(true)} />
      <DialogContent title="Attach to a transaction" description={name}>
        <div className="flex flex-col gap-3">
          <Field label="Find the transaction" help="A name, number, memo or amount, such as 42.18" error={error}>
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          </Field>
          <div aria-live="polite" aria-busy={searching} className="flex flex-col">
            {q.trim().length < 2 ? <p className="text-muted">Type at least 2 characters.</p>
              : found && found.hits.length === 0 ? <p className="text-muted">Nothing matches {`“${q.trim()}”`}.</p>
              : found && (
                <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
                  {found.hits.map((h) => (
                    <li key={h.id}>
                      <button type="button" disabled={saving} onClick={() => attach(h)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-sunken focus-visible:bg-surface-sunken focus-visible:outline-none disabled:opacity-60">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold" title={h.title}>{h.title}</span>
                          <span className="block truncate text-xs text-muted">{[h.date && formatDate(h.date), h.detail].filter(Boolean).join(" · ")}</span>
                        </span>
                        {h.cents != null && <Amount cents={h.cents} className="shrink-0" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            {found?.more && <p className="mt-2 text-xs text-muted">More match. Type more to narrow it down.</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
