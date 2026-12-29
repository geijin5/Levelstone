"use client";
import * as React from "react";
import Link from "next/link";
import { Camera, Search } from "lucide-react";
import { Input } from "@/components/ui";
import { ALLERGENS } from "@/lib/allergens";
import type { RecipeRow } from "@/lib/services/recipes";
import { AllergenPills } from "./allergen-pills";

/** the cards, found by name, with a way to hide anything a customer can't have */
export function RecipeList({ rows, owner }: { rows: RecipeRow[]; owner: boolean }) {
  const [q, setQ] = React.useState("");
  const [avoid, setAvoid] = React.useState<string[]>([]);
  const shown = rows.filter((r) => (!q || r.name.toLowerCase().includes(q.toLowerCase()) || r.category.toLowerCase().includes(q.toLowerCase()))
    && !avoid.some((a) => r.allergens.includes(a) || r.may_contain.includes(a)));
  const groups = [...new Set(shown.map((r) => r.category))];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <label className="relative block max-w-sm">
          <span className="sr-only">Find a card</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a drink or sundae" className="pl-9" />
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-xs text-muted">Customer can’t have (hides anything that has it or may contain it)</legend>
          <div className="flex flex-wrap gap-1.5">
            {ALLERGENS.map((a) => {
              const on = avoid.includes(a.key);
              return (
                <button key={a.key} type="button" aria-pressed={on} onClick={() => setAvoid(on ? avoid.filter((x) => x !== a.key) : [...avoid, a.key])}
                  className={`min-h-9 rounded-full border px-3 text-sm ${on ? "border-accent bg-accent text-on-accent line-through" : "border-border hover:bg-surface-sunken"}`}>
                  {a.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        {avoid.length > 0 && <p role="status" className="text-sm">{shown.length} {shown.length === 1 ? "card" : "cards"} without {avoid.map((a) => ALLERGENS.find((x) => x.key === a)!.label.toLowerCase()).join(", ")}. Always check the card and the tubs’ labels.</p>}
      </div>
      {!shown.length && <p className="text-sm text-muted">Nothing matches.</p>}
      {groups.map((g) => (
        <section key={g} aria-labelledby={`cat-${g}`} className="flex flex-col gap-2">
          <h2 id={`cat-${g}`} className="text-sm font-semibold">{g}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shown.filter((r) => r.category === g).map((r) => (
              <li key={r.id}>
                <Link href={`/recipes/${r.id}`} className="flex h-full gap-3 rounded-lg border border-border bg-surface p-3 hover:bg-surface-sunken">
                  {r.has_photo
                    ? <img src={`/api/recipes/${r.id}/photo?v=${encodeURIComponent(r.updated_at)}`} alt="" className="size-16 shrink-0 rounded-md object-cover" loading="lazy" />
                    : <span aria-hidden className="flex size-16 shrink-0 items-center justify-center rounded-md bg-surface-sunken text-muted"><Camera className="size-5" /></span>}
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="font-semibold">{r.name}{r.size ? <span className="font-normal text-muted"> · {r.size}</span> : null}</span>
                    {owner && !r.is_active && <span className="text-xs text-muted">Off the menu</span>}
                    <AllergenPills allergens={r.allergens} mayContain={r.may_contain} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
