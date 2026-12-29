"use client";
import { Copy } from "lucide-react";
import { Button, useToast } from "@/components/ui";

/** a piece of code to paste into the business's website, with a copy button */
export function CodeBox({ label, code }: { label: string; code: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(code); toast({ tone: "success", title: "Copied" }); }}><Copy aria-hidden className="size-4" />Copy</Button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-surface-sunken p-3 text-xs whitespace-pre-wrap break-all" aria-label={label}>{code}</pre>
    </div>
  );
}
