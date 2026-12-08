"use client";
import { Copy } from "lucide-react";
import { Button, Input, useToast } from "@/components/ui";

export function CopyText({ value, label }: { value: string; label: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input value={value} readOnly aria-label={label} className="max-w-md flex-1 num" onFocus={(e) => e.currentTarget.select()} />
      <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(value); toast({ tone: "success", title: "Copied" }); }}><Copy aria-hidden className="size-4" />Copy</Button>
    </div>
  );
}
