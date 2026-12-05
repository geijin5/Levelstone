"use client";
import * as React from "react";
import { UploadCloud } from "lucide-react";
import { cn, focusRing } from "./cn";

const MB = 1024 * 1024;

/**
 * Drop zone that is also a real file input (keyboard: Tab to it, Enter/Space opens the picker).
 * Validates type and size before upload; the 25 MB cap matches attachments.size_bytes in schema.sql.
 */
export function FileDrop({
  accept,
  maxBytes = 25 * MB,
  multiple,
  onFiles,
  label = "Drop files here or browse",
  hint,
  error,
}: {
  accept?: string;
  maxBytes?: number;
  multiple?: boolean;
  onFiles: (files: File[], rejected: { file: File; reason: string }[]) => void;
  label?: string;
  hint?: string;
  error?: string;
}) {
  const [over, setOver] = React.useState(false);
  const id = React.useId();
  const take = (list: FileList | null) => {
    if (!list) return;
    const ok: File[] = [];
    const bad: { file: File; reason: string }[] = [];
    const types = accept?.split(",").map((t) => t.trim().toLowerCase());
    for (const f of Array.from(list)) {
      const typeOk = !types || types.some((t) => (t.startsWith(".") ? f.name.toLowerCase().endsWith(t) : t.endsWith("/*") ? f.type.startsWith(t.slice(0, -1)) : f.type === t));
      if (!typeOk) bad.push({ file: f, reason: "This file type isn't supported" });
      else if (f.size > maxBytes) bad.push({ file: f, reason: `Larger than ${Math.round(maxBytes / MB)} MB` });
      else ok.push(f);
    }
    onFiles(ok, bad);
  };
  return (
    <div>
      <label
        htmlFor={id}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center text-sm",
          over ? "border-accent bg-accent-subtle" : "border-border-strong bg-surface hover:bg-surface-sunken",
          error && "border-danger",
          "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus",
        )}
      >
        <UploadCloud aria-hidden className="size-6 text-muted" />
        <span className="font-semibold text-fg">{label}</span>
        {hint && <span className="text-xs text-muted">{hint}</span>}
        <input id={id} type="file" accept={accept} multiple={multiple} className={cn("sr-only", focusRing)} onChange={(e) => take(e.target.files)} aria-invalid={!!error || undefined} />
      </label>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
