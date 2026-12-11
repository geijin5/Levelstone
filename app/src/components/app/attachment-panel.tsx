"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, ImageIcon, X } from "lucide-react";
import { Banner, Button, Field, FileDrop, IconButton, Select, formatDate, useToast } from "@/components/ui";
import { linkAttachmentAction, removeAttachmentFrom } from "./attachment-actions";
import { fileSize } from "@/lib/util/file-size";
import { sendFile } from "./upload";

export type PanelFile = { id: string; name: string; size: number; mime: string };


/** upload one file and attach it; resolves to an error message, or null when saved */
export async function uploadFile(file: File, transactionId: string | null, onProgress?: (fraction: number) => void): Promise<string | null> {
  return (await sendFile(file, transactionId, onProgress)).error ?? null;
}

export function AttachmentPanel({ transactionId, canWrite, accept, files, loose = [], dropLabel = "Drop files here, or browse" }: { transactionId: string; canWrite: boolean; accept: string; files: PanelFile[]; loose?: { id: string; name: string; addedOn: string }[]; dropLabel?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<string[]>([]);
  const [, start] = React.useTransition();

  async function onFiles(ok: File[], bad: { file: File; reason: string }[]) {
    const errs = bad.map((b) => `${b.file.name}: ${b.reason}`);
    for (const f of ok) {
      setBusy(`Uploading ${f.name}…`);
      const e = await uploadFile(f, transactionId, (p) => setBusy(`Uploading ${f.name}… ${Math.round(p * 100)}%`));
      if (e) errs.push(`${f.name}: ${e}`);
    }
    setBusy(null);
    setErrors(errs);
    if (ok.length > errs.length - bad.length) router.refresh();
  }

  const remove = (f: PanelFile) =>
    start(async () => {
      const r = await removeAttachmentFrom(f.id, transactionId);
      if (!r.ok) return toast({ tone: "danger", title: "Not removed", description: r.message });
      toast({ tone: "success", title: `${f.name} removed`, description: "It's still under Attachments if you need it." });
      router.refresh();
    });

  return (
    <section aria-labelledby="att-h" className="flex flex-col gap-3">
      <h2 id="att-h" className="text-sm font-semibold">Attachments</h2>
      {files.length === 0 && !canWrite && <p className="text-sm text-muted">No files attached.</p>}
      {files.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-4 py-2 text-sm">
              {f.mime.startsWith("image/") ? <ImageIcon aria-hidden className="size-4 shrink-0 text-muted" /> : <FileText aria-hidden className="size-4 shrink-0 text-muted" />}
              <a href={`/api/attachments/${f.id}`} className="min-w-0 flex-1 text-accent wrap-anywhere underline-offset-2 hover:underline" download>{f.name}</a>
              <span className="num shrink-0 text-xs text-muted">{fileSize(f.size)}</span>
              {canWrite && <IconButton label={`Remove ${f.name}`} icon={<X />} onClick={() => remove(f)} />}
            </li>
          ))}
        </ul>
      )}
      {errors.length > 0 && <Banner tone="danger" title="Some files weren't attached">{errors.map((e) => <span key={e} className="block wrap-anywhere">{e}</span>)}</Banner>}
      {canWrite && (
        <>
          <FileDrop accept={accept} multiple onFiles={onFiles} label={dropLabel} hint="PDF, photos or spreadsheets, up to 25 MB each" />
          <p role="status" aria-live="polite" className="text-sm text-muted">{busy}</p>
          {loose.length > 0 && <AttachLoose transactionId={transactionId} loose={loose} />}
        </>
      )}
    </section>
  );
}

/** pick a file uploaded earlier and not attached to anything yet */
function AttachLoose({ transactionId, loose }: { transactionId: string; loose: { id: string; name: string; addedOn: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pick, setPick] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      if (!pick) return setError("Choose a file");
      setError(undefined);
      start(async () => {
        const r = await linkAttachmentAction(pick, transactionId);
        if (!r.ok) return setError(r.message);
        toast({ tone: "success", title: `${loose.find((f) => f.id === pick)?.name} attached` });
        setPick("");
        router.refresh();
      });
    }}>
      <Field label="Or attach a file you uploaded earlier" error={error} className="min-w-0 flex-1 basis-64">
        <Select value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose one of {loose.length} unattached file{loose.length === 1 ? "" : "s"}</option>
          {loose.map((f) => <option key={f.id} value={f.id}>{f.name} · added {formatDate(f.addedOn)}</option>)}
        </Select>
      </Field>
      <Button type="submit" variant="secondary" loading={pending}>Attach</Button>
    </form>
  );
}
