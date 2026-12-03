"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Banner, ConfirmDialog, FileDrop, IconButton, useToast } from "@/components/ui";
import { uploadFile } from "@/components/app/attachment-panel";
import { deleteAttachmentAction } from "@/components/app/attachment-actions";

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
