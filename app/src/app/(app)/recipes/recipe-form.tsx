"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Banner, Button, Field, Input, Textarea } from "@/components/ui";
import { ALLERGENS, type Allergen } from "@/lib/allergens";
import { saveRecipeAction } from "./actions";

export type RecipeDraft = { name: string; category: string; size: string; ingredients: string; steps: string; notes: string; allergens: Allergen[]; mayContain: Allergen[] };

export function RecipeForm({ id, initial, categories }: { id: string | null; initial: RecipeDraft; categories: string[] }) {
  const router = useRouter();
  const [v, setV] = React.useState(initial);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const [pending, start] = React.useTransition();
  const set = <K extends keyof RecipeDraft>(k: K, val: RecipeDraft[K]) => setV((o) => ({ ...o, [k]: val }));
  const err = (f: string) => (error?.field === f ? error.message : undefined);
  const mark = (a: Allergen, how: "none" | "contains" | "may") => setV((o) => ({
    ...o, allergens: how === "contains" ? [...new Set([...o.allergens, a])] : o.allergens.filter((x) => x !== a),
    mayContain: how === "may" ? [...new Set([...o.mayContain, a])] : o.mayContain.filter((x) => x !== a),
  }));
  return (
    <form className="flex max-w-2xl flex-col gap-5" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      start(async () => {
        const r = await saveRecipeAction(id, v);
        if (!r.ok) return setError({ message: r.message, field: r.field });
        router.push(`/recipes/${r.data}`);
      });
    }}>
      {error && !["name"].includes(error.field ?? "") && <Banner tone="danger" title={error.message} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2" error={err("name")}><Input value={v.name} maxLength={100} onChange={(e) => set("name", e.target.value)} placeholder="Blue Lagoon loaded tea" required /></Field>
        <Field label="Kind" help="Cards are grouped by this"><Input value={v.category} maxLength={40} list="recipe-kinds" onChange={(e) => set("category", e.target.value)} placeholder="Loaded teas" /></Field>
        <datalist id="recipe-kinds">{[...new Set([...categories, "Loaded teas", "Sundaes", "Shakes", "Ice cream flavors", "Cones"])].map((c) => <option key={c} value={c} />)}</datalist>
        <Field label="Size (optional)"><Input value={v.size} maxLength={60} onChange={(e) => set("size", e.target.value)} placeholder="24 oz" /></Field>
      </div>
      <Field label="What goes in (optional)" help="One a line, with amounts"><Textarea rows={5} value={v.ingredients} maxLength={2000} onChange={(e) => set("ingredients", e.target.value)} placeholder={"1 scoop Lift Off\n2 pumps blue raspberry\nIce to the line"} /></Field>
      <Field label="How to make it (optional)" help="One step a line; they’re numbered for you"><Textarea rows={6} value={v.steps} maxLength={4000} onChange={(e) => set("steps", e.target.value)} placeholder={"Fill the cup with ice\nAdd the syrups\nTop with water and stir"} /></Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">Allergens</legend>
        <p className="text-xs text-muted">“May contain” is for shared scoops, toppings or machines.</p>
        <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {ALLERGENS.map((a) => {
            const how = v.allergens.includes(a.key) ? "contains" : v.mayContain.includes(a.key) ? "may" : "none";
            return (
              <div key={a.key} role="radiogroup" aria-label={a.label} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="text-sm">{a.label}</span>
                <span className="flex gap-1 text-sm">
                  {(["none", "contains", "may"] as const).map((o) => (
                    <label key={o} className={`flex min-h-9 cursor-pointer items-center rounded-md border px-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${how === o ? "border-accent bg-accent-subtle font-medium" : "border-border"}`}>
                      <input type="radio" name={`al-${a.key}`} className="sr-only" checked={how === o} onChange={() => mark(a.key, o)} />
                      {o === "none" ? "No" : o === "contains" ? "Contains" : "May contain"}
                    </label>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      </fieldset>
      <Field label="Notes (optional)"><Textarea rows={2} value={v.notes} maxLength={500} onChange={(e) => set("notes", e.target.value)} placeholder="Sugar-free syrup on request" /></Field>
      <div className="flex gap-2">
        <Button type="submit" loading={pending}>{id ? "Save card" : "Add card"}</Button>
        <Button type="button" variant="ghost" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  );
}
