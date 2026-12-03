"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, ImageIcon, X } from "lucide-react";
import { Banner, FileDrop, IconButton, useToast } from "@/components/ui";
import { removeAttachmentFrom } from "./attachment-actions";
import { fileSize } from "@/lib/util/file-size";
import { MAX_BYTES, UNSUPPORTED, sniff } from "@/lib/util/file-kind";

export type PanelFile = { id: string; name: string; size: number; mime: string };


/** upload one file to the attachments route; resolves to an error message, or null when saved */
export async function uploadFile(file: File, transactionId: string | null): Promise<string | null> {
  if (file.size > MAX_BYTES) return "That file is larger than 25 MB";
  if (!sniff(file.name, new Uint8Array(await file.slice(0, 8192).arrayBuffer()))) return UNSUPPORTED;
  const body = new FormData();
  body.set("file", file);
  if (transactionId) body.set("transactionId", transactionId);
  try {
    const r = await fetch("/api/attachments", { method: "POST", body });
    if (r.redirected || r.url.includes("/sign-in")) return "You were signed out. Sign in and try again.";
    if (!r.ok) return ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "The file wasn't saved. Try again.";
    return null;
  } catch {
    return "Couldn't reach the server. Check your connection and try again.";
  }
}

export function AttachmentPanel({ transactionId, canWrite, accept, files }: { transactionId: string; canWrite: boolean; accept: string; files: PanelFile[] }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<string[]>([]);
  const [, start] = React.useTransition();

  async function onFiles(ok: File[], bad: { file: File; reason: string }[]) {
    const errs = bad.map((b) => `${b.file.name}: ${b.reason}`);
    for (const f of ok) {
      setBusy(`Uploading ${f.name}…`);
      const e = await uploadFile(f, transactionId);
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
          <FileDrop accept={accept} multiple onFiles={onFiles} label="Drop a receipt or bill here, or browse" hint="PDF, photos or spreadsheets, up to 25 MB each" />
          <p role="status" aria-live="polite" className="text-sm text-muted">{busy}</p>
        </>
      )}
    </section>
  );
}
