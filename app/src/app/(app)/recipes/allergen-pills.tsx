import { allergenLabel } from "@/lib/allergens";

/** what's in it, in words (never color alone): "Contains" pills, then "May contain" */
export function AllergenPills({ allergens, mayContain, size = "sm" }: { allergens: string[]; mayContain: string[]; size?: "sm" | "lg" }) {
  const pill = size === "lg" ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-xs";
  if (!allergens.length && !mayContain.length) return <span className={size === "lg" ? "text-sm text-muted" : "text-xs text-muted"}>No allergens marked</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {allergens.length > 0 && <span className="sr-only">Contains:</span>}
      {allergens.map((a) => <span key={a} className={`rounded-full bg-warning-subtle font-medium text-warning ${pill}`}>{allergenLabel(a)}</span>)}
      {mayContain.length > 0 && <span className={size === "lg" ? "ml-1 text-sm text-muted" : "ml-1 text-xs text-muted"}>May contain:</span>}
      {mayContain.map((a) => <span key={a} className={`rounded-full border border-dashed border-border text-muted ${pill}`}>{allergenLabel(a)}</span>)}
    </span>
  );
}
