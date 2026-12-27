import { Banner, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import type { Summary } from "@/lib/services/stock-count";

const money = (c: number) => (Math.abs(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmt = (n: number) => Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 3 });

export function CountSummary({ summary: s, finished }: { summary: Summary; finished?: boolean }) {
  const rows = (list: Summary["short"], caption: string, word: string) => (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <caption className="sr-only">{caption}</caption>
        <THead><tr><Th>Item</Th><Th numeric>{word}</Th><Th numeric>Cost, about</Th></tr></THead>
        <TBody>{list.map((d) => <Tr key={d.name}><Td>{d.name}</Td><Td numeric>{fmt(d.diff)} {d.unit}</Td><Td numeric>{d.cents == null ? <span className="text-muted">No cost set</span> : money(d.cents)}</Td></Tr>)}</TBody>
      </Table>
    </div>
  );
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted">{s.counted} counted{s.skipped ? `, ${s.skipped} skipped` : ""}{s.not_reached ? `, ${s.not_reached} not counted${finished ? "" : " yet"}` : ""}.</p>
      {!s.short.length && !s.over.length && s.counted > 0 && <Banner tone="success" title="Everything matched">What you counted is what Stock expected.</Banner>}
      {s.short.length > 0 && (
        <section aria-labelledby="h-short" className="flex flex-col gap-2">
          <h2 id="h-short" className="text-base font-semibold">Fewer than expected{s.short_cents ? `: about ${money(s.short_cents)}` : ""}</h2>
          {rows(s.short, "Items with fewer than Stock expected", "Short")}
        </section>
      )}
      {s.over.length > 0 && (
        <section aria-labelledby="h-over" className="flex flex-col gap-2">
          <h2 id="h-over" className="text-base font-semibold">More than expected</h2>
          {rows(s.over, "Items with more than Stock expected", "Extra")}
          <p className="text-xs text-muted">Usually stock that came in without being scanned, or a Square item that isn’t linked to what it uses.</p>
        </section>
      )}
      {s.unpriced > 0 && <p className="text-xs text-muted">Add a cost per unit on Stock → Profit per item to see what the rest cost.</p>}
    </div>
  );
}
