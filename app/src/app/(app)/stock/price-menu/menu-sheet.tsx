import { cn, formatMoney } from "@/components/ui";
import type { PriceMenu } from "@/lib/services/price-menu";

/** the menu as printed: the same on the page and on paper */
export function MenuSheet({ m, business }: { m: PriceMenu; business: string }) {
  const sign = m.layout === "sign";
  return (
    <article aria-label="Price menu" className={cn("mx-auto w-full max-w-3xl rounded-lg border border-border bg-surface p-6 print:max-w-none print:border-0 print:p-0", sign && "max-w-4xl")}>
      <h2 className={cn("text-center font-semibold", sign ? "text-4xl" : "text-3xl")}>{m.title || business}</h2>
      <div className={cn("mt-6 grid gap-x-10 gap-y-6", !sign && "sm:grid-cols-2 print:grid-cols-2")}>
        {m.sections.map((s) => (
          <section key={s.name} className="break-inside-avoid">
            <h3 className={cn("border-b-2 border-fg pb-1 font-semibold uppercase tracking-wide", sign ? "text-2xl" : "text-lg")}>{s.name}</h3>
            <ul className="mt-2 flex flex-col gap-2">
              {s.items.map((i) => (
                <li key={i.name} className={cn(sign ? "text-2xl" : "text-base")}>
                  {i.prices.length === 1 && !i.prices[0].option
                    ? <div className="flex items-baseline gap-2"><span>{i.name}</span><span aria-hidden className="flex-1 border-b border-dotted border-border-strong" /><span className="font-semibold tabular-nums">{formatMoney(i.prices[0].cents)}</span></div>
                    : <>
                        <div>{i.name}</div>
                        <div className={cn("flex flex-wrap gap-x-4 text-muted", sign ? "text-xl" : "text-sm")}>
                          {i.prices.map((p) => <span key={`${p.option}-${p.cents}`}>{p.option ? `${p.option} ` : ""}<span className="font-semibold tabular-nums text-fg">{formatMoney(p.cents)}</span></span>)}
                        </div>
                      </>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {m.footer && <p className={cn("mt-8 text-center text-muted", sign ? "text-xl" : "text-sm")}>{m.footer}</p>}
    </article>
  );
}
