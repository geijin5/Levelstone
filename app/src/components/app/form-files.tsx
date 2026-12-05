"use client";
import * as React from "react";
import { FileText, ImageIcon, X } from "lucide-react";
import { Banner, FileDrop, IconButton } from "@/components/ui";
import { ACCEPT } from "@/lib/util/file-kind";
import { fileSize } from "@/lib/util/file-size";
import { sendFile } from "./upload";
import { deleteAttachmentAction } from "./attachment-actions";

export type FormFile = { id: string; name: string; size: number; image: boolean };

/**
 * Attachments on a form that isn't saved yet. Each file uploads as soon as it's dropped (so a big
 * one is done by the time you save) and waits, unattached; saving the form attaches them all.
 * Taking one off before saving deletes it. One left behind by a form that's never saved stays
 * under Attachments, where it can be deleted (attaching it later is fixes.md #4, not built).
 */
export function FormFiles({ files, onChange, onBusyChange, hint }: {
  files: FormFile[];
  onChange: (f: FormFile[]) => void;
  onBusyChange?: (busy: boolean) => void;
  hint?: string;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<string[]>([]);
  const current = React.useRef(files);
  current.current = files;

  async function onFiles(ok: File[], bad: { file: File; reason: string }[]) {
    const errs = bad.map((b) => `${b.file.name}: ${b.reason}`);
    onBusyChange?.(true);
    for (const f of ok) {
      setBusy(`Uploading ${f.name}…`);
      const r = await sendFile(f, null, (p) => setBusy(`Uploading ${f.name}… ${Math.round(p * 100)}%`));
      if (r.error != null) errs.push(`${f.name}: ${r.error}`);
      else {
        const next = [...current.current, { id: r.id, name: f.name, size: f.size, image: f.type.startsWith("image/") }];
        current.current = next;
        onChange(next);
      }
    }
    setBusy(ok.length ? `${ok.length - (errs.length - bad.length)} of ${ok.length} uploaded. They’re attached when you save.` : null);
    setErrors(errs);
    onBusyChange?.(false);
  }

  function remove(f: FormFile) {
    onChange(current.current.filter((x) => x.id !== f.id));
    // it was never attached to anything: don't leave it lying around under Attachments
    void deleteAttachmentAction(f.id);
    setBusy(`${f.name} removed`);
  }

  return (
    <section aria-labelledby="form-files-h" className="flex flex-col gap-3">
      <h2 id="form-files-h" className="text-sm font-semibold">Attachments</h2>
      {files.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-4 py-2 text-sm">
              {f.image ? <ImageIcon aria-hidden className="size-4 shrink-0 text-muted" /> : <FileText aria-hidden className="size-4 shrink-0 text-muted" />}
              <span className="min-w-0 flex-1 wrap-anywhere">{f.name}</span>
              <span className="num shrink-0 text-xs text-muted">{fileSize(f.size)}</span>
              <IconButton label={`Remove ${f.name}`} icon={<X />} onClick={() => remove(f)} />
            </li>
          ))}
        </ul>
      )}
      {errors.length > 0 && <Banner tone="danger" title="Some files weren't added">{errors.map((e) => <span key={e} className="block wrap-anywhere">{e}</span>)}</Banner>}
      <FileDrop accept={ACCEPT} multiple onFiles={onFiles} label="Drop files here, or browse" hint={hint ?? "PDF, photos or spreadsheets, up to 25 MB each. Attached when you save."} />
      <p role="status" aria-live="polite" className="text-sm text-muted">{busy}</p>
    </section>
  );
}
