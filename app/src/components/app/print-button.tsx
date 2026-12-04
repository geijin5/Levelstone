"use client";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui";

/** the browser's print dialog, which also saves as PDF; the app's header and sidebar aren't printed */
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <Button variant="secondary" className="print:hidden" onClick={() => window.print()}>
      <Printer aria-hidden className="size-4" />{label}
    </Button>
  );
}
