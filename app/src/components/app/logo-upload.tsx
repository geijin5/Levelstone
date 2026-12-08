"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, useToast } from "@/components/ui";
import { deleteLogo, saveLogo } from "@/app/(app)/accounting/actions";

/** the same limits as lib/services/logo.ts, which can't be imported here (it's server-only) */
export const LOGO_MAX_BYTES = 500 * 1024;
export const LOGO_ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg";
export const LOGO_HELP = "PNG or JPEG, up to 500 KB. A wide logo on a white or clear background looks best.";

/** checks a chosen logo file in the browser (the server checks again); returns the problem, or null */
export function logoProblem(f: File): string | null {
  if (!/^image\/(png|jpeg)$/.test(f.type)) return "Use a PNG or JPEG image for the logo";
  if (f.size > LOGO_MAX_BYTES) return "The logo must be 500 KB or smaller. Try a smaller PNG or JPEG.";
  return null;
}

/** a preview URL for a chosen file, released when it changes or the component goes */
export function useObjectUrl(file: File | null): string | null {
  const url = React.useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  React.useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/**
 * Choose, save or remove the business's logo (Settings and the account page). Admins only: the
 * actions check, and the database refuses anyone else.
 */
export function LogoUpload({ logoUrl, onDone, onCancel }: { logoUrl: string | null; onDone?: () => void; onCancel?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [file, setFile] = React.useState<File | null>(null);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  // said here as well as in a toast: the account page sits outside the app shell that shows toasts
  const [done, setDone] = React.useState<string | null>(null);
  const preview = useObjectUrl(file);
  const inputRef = React.useRef<HTMLInputElement>(null);

  function choose(f: File | null) {
    setError(null);
    setDone(null);
    setFile(null);
    if (!f) return;
    const problem = logoProblem(f);
    if (problem) return setError({ message: problem, field: "logo" });
    setFile(f);
  }

  function run(fn: () => Promise<{ ok: boolean; message?: string; field?: string }>, title: string) {
    setError(null);
    setDone(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) return setError({ message: r.message ?? "Not saved", field: r.field });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      toast({ tone: "success", title });
      setDone(title);
      router.refresh();
      onDone?.();
    });
  }

  const shown = preview ?? logoUrl;
  return (
    <div className="flex flex-col gap-4">
      {error && error.field !== "logo" && <Banner tone="danger" title="Not saved">{error.message}</Banner>}
      {shown && (
        // eslint-disable-next-line @next/next/no-img-element -- a data: URL or a local preview; nothing for the image optimizer to do
        <img src={shown} alt={preview ? "The logo you chose" : "Your logo"} className="block h-auto max-h-16 w-auto max-w-[200px]" />
      )}
      <Field label={logoUrl ? "Replace with" : "Image"} error={error?.field === "logo" ? error.message : undefined} help={LOGO_HELP}>
        <Input ref={inputRef} type="file" accept={LOGO_ACCEPT} onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => {
          if (!file) return setError({ message: "Choose an image", field: "logo" });
          const form = new FormData();
          form.set("logo", file);
          run(() => saveLogo(form), "Logo saved");
        }} loading={pending}>Save logo</Button>
        {onCancel && <Button variant="secondary" onClick={() => { choose(null); onCancel(); }}>Cancel</Button>}
        {logoUrl && <Button variant="secondary" onClick={() => run(() => deleteLogo(), "Logo removed")} disabled={pending}>Remove logo</Button>}
      </div>
      <p role="status" className="text-sm text-success empty:hidden">{done}</p>
    </div>
  );
}
