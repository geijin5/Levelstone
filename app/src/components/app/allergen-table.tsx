import { ALLERGENS } from "@/lib/allergens";
import type { RecipeRow } from "@/lib/services/recipes";

/** every item and the allergens it contains (●) or may contain (◐), grouped by kind */
export function AllergenTable({ rows }: { rows: Pick<RecipeRow, "id" | "name" | "category" | "allergens" | "may_contain">[] }) {
  const used = ALLERGENS.filter((a) => rows.some((r) => r.allergens.includes(a.key) || r.may_contain.includes(a.key)));
  const cols = used.length ? used : ALLERGENS.slice(0, 9);
  const groups = [...new Set(rows.map((r) => r.category))];
  return (
    <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm print:text-xs">
          <caption className="sr-only">Allergens in each item: contains, may contain, or none</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="sticky left-0 bg-surface py-2 pr-3 text-left font-semibold">Item</th>
              {cols.map((a) => <th key={a.key} scope="col" className="px-1.5 py-2 text-center font-medium">{a.label}</th>)}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr><th scope="rowgroup" colSpan={cols.length + 1} className="pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-muted">{g}</th></tr>
              {rows.filter((r) => r.category === g).map((r) => (
                <tr key={r.id} className="border-b border-border">
                  <th scope="row" className="sticky left-0 bg-surface py-1.5 pr-3 text-left font-normal">{r.name}</th>
                  {cols.map((a) => {
                    const c = r.allergens.includes(a.key), m = r.may_contain.includes(a.key);
                    return <td key={a.key} className="px-1.5 py-1.5 text-center">
                      {c ? <span aria-label="contains" className="font-semibold">●</span> : m ? <span aria-label="may contain">◐</span> : <span className="sr-only">no</span>}
                    </td>;
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
  );
}
