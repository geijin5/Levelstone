import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { getRecipe } from "@/lib/services/recipes";
import { recipeCost, type RecipeCost } from "@/lib/services/recipe-costs";
import { Banner, buttonStyles, formatMoney } from "@/components/ui";
import { PageBody, TableSkeleton } from "@/components/app/page-header";
import { AllergenPills } from "../allergen-pills";
import { CardActions, PhotoControl } from "../recipe-controls";

export const metadata: Metadata = { title: "Recipe card" };
const lines = (t: string | null) => (t ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

async function Card({ params }: { params: Promise<{ id: string }> }) {
  const [{ db, company }, { id }] = await Promise.all([appContext(), params]);
  if (!isUuid(id)) notFound();
  const r = await getRecipe(db, company.id, id);
  if (!r) notFound();
  const owner = can(company.role, "write");
  const cost = company.role === "staff" ? null : await recipeCost(db, company.id, id);
  const ingredients = lines(r.ingredients), steps = lines(r.steps).map((s) => s.replace(/^\d+[.)]\s*/, ""));
  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-5">
      <Link href="/recipes" className="text-sm text-accent underline print:hidden">All recipes</Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-muted">{r.category}{r.size ? ` · ${r.size}` : ""}</span>
          <h1 className="text-2xl font-semibold">{r.name}</h1>
        </div>
        {owner && <Link href={`/recipes/${r.id}/edit`} className={`${buttonStyles({ variant: "secondary" })} print:hidden`}><Pencil aria-hidden className="size-4" />Edit</Link>}
      </header>
      {!r.is_active && <Banner tone="info" title="Off the menu right now" />}
      {r.has_photo && <img src={`/api/recipes/${r.id}/photo?v=${encodeURIComponent(r.updated_at)}`} alt={`${r.name}, made up`} className="max-h-96 w-full rounded-lg object-cover" />}
      {owner && <PhotoControl id={r.id} hasPhoto={r.has_photo} />}
      <section aria-labelledby="allergens" className="flex flex-col gap-2">
        <h2 id="allergens" className="font-semibold">Allergens</h2>
        <AllergenPills allergens={r.allergens} mayContain={r.may_contain} size="lg" />
      </section>
      {ingredients.length > 0 && (
        <section aria-labelledby="ingredients" className="flex flex-col gap-2">
          <h2 id="ingredients" className="font-semibold">What goes in</h2>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-lg">{ingredients.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </section>
      )}
      {steps.length > 0 && (
        <section aria-labelledby="steps" className="flex flex-col gap-2">
          <h2 id="steps" className="font-semibold">How to make it</h2>
          <ol className="flex list-decimal flex-col gap-2 pl-6 text-lg">{steps.map((l, i) => <li key={i}>{l}</li>)}</ol>
        </section>
      )}
      {r.notes && <p className="whitespace-pre-wrap rounded-lg bg-surface-sunken p-3 text-sm">{r.notes}</p>}
      {cost && <CostSection id={r.id} c={cost} owner={owner} />}
      {owner && <CardActions id={r.id} name={r.name} active={r.is_active} />}
    </article>
  );
}

const amt = (c: number) => formatMoney(Math.round(c));
const qty = (n: number) => { const d = Math.round(1 / n); return n < 1 && Math.abs(1 / d - n) < 1e-6 ? `1/${d}` : String(n); };
function CostSection({ id, c, owner }: { id: string; c: RecipeCost; owner: boolean }) {
  if (!c.lines.length && c.price_cents == null)
    return owner ? <p className="text-sm print:hidden"><Link href={`/recipes/${id}/cost`} className="text-accent underline">Add what it costs to make</Link> to see its margin. Staff won’t see it.</p> : null;
  return (
    <section aria-labelledby="cost" className="flex flex-col gap-2 rounded-lg border border-border p-4 print:hidden">
      <div className="flex items-center justify-between gap-3">
        <h2 id="cost" className="font-semibold">Cost to make <span className="text-xs font-normal text-muted">(staff don’t see this)</span></h2>
        {owner && <Link href={`/recipes/${id}/cost`} className="text-sm text-accent underline">Change</Link>}
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {c.lines.map((l) => (
          <li key={l.id} className="flex justify-between gap-3">
            <span>{qty(l.qty)} {l.unit ? `${l.unit} ` : "× "}{l.name}</span>
            <span className="tabular-nums">{l.cost_cents == null ? <span className="text-warning">no cost yet</span> : amt(l.cost_cents)}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-border pt-2 text-sm">
        Costs <strong>{amt(c.cost_cents)}</strong>{!c.complete && c.lines.length > 0 && " so far"}
        {c.price_cents != null && <>, sells for <strong>{formatMoney(c.price_cents)}</strong></>}
        {c.margin_pct != null && <>: <strong className={c.margin_pct < 60 ? "text-danger" : ""}>{formatMoney(c.profit_cents!)} ({c.margin_pct}%)</strong> left on each</>}
      </p>
    </section>
  );
}

export default function RecipePage({ params }: { params: Promise<{ id: string }> }) {
  return <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Card params={params} /></Suspense></PageBody>;
}
