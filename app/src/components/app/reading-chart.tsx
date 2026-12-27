"use client";
import * as React from "react";
import type { ReadingSeries } from "@/lib/services/checklists";

/**
 * One thing measured over time (a freezer's temperature): a 2px line through each reading, the OK
 * range as a shaded band, readings outside it as red points (and listed with a warning beside the
 * chart, so it's never colour alone). Hover or tap shows the reading. Theme colours only.
 */
const W = 640, H = 220, PAD = { l: 40, r: 12, t: 12, b: 26 };
const short = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function ReadingChart({ series, tz, from, to }: { series: ReadingSeries; tz: string; from: string; to: string }) {
  const [hover, setHover] = React.useState<number | null>(null);
  const pts = series.readings;
  const t = (iso: string) => Date.parse(iso);
  const x0 = Date.parse(`${from}T00:00:00Z`), x1 = Date.parse(`${to}T23:59:59Z`);
  const vals = [...pts.map((p) => p.value), ...(series.min != null ? [series.min] : []), ...(series.max != null ? [series.max] : [])];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 4) { lo -= 2; hi += 2; }
  // round steps of 1, 2, 5, 10 or 20 degrees, about four of them
  const step = [1, 2, 5, 10, 20, 50].find((x) => (hi - lo) / x <= 5) ?? 100;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (hi === lo) hi = lo + step;
  const X = (ms: number) => PAD.l + ((ms - x0) / Math.max(1, x1 - x0)) * (W - PAD.l - PAD.r);
  const Y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (H - PAD.t - PAD.b);
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const days = Math.round((x1 - x0) / 86400000);
  const dateTicks = Array.from({ length: 5 }, (_, i) => new Date(x0 + ((x1 - x0) * i) / 4).toISOString().slice(0, 10));
  const unit = series.unit ?? "";
  const time = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const svg = React.useRef<SVGSVGElement>(null);

  function move(e: React.PointerEvent) {
    const r = svg.current!.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * W;
    let best = -1, d = Infinity;
    pts.forEach((p, i) => { const dd = Math.abs(X(t(p.at)) - mx); if (dd < d) { d = dd; best = i; } });
    setHover(best >= 0 ? best : null);
  }
  const h = hover != null ? pts[hover] : null;
  const range = series.min != null && series.max != null ? `${series.min} to ${series.max}${unit}` : series.max != null ? `${series.max}${unit} or below` : series.min != null ? `${series.min}${unit} or above` : null;

  return (
    <figure className="flex flex-col gap-2">
      <div className="relative">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none" role="img"
          aria-label={`${series.text}${series.location ? ` at ${series.location}` : ""}: ${pts.length} readings over ${days} days${range ? `, OK ${range}` : ""}`}
          onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
          {series.min != null || series.max != null ? (
            <rect x={PAD.l} width={W - PAD.l - PAD.r} y={Y(Math.min(hi, series.max ?? hi))} height={Math.max(0, Y(Math.max(lo, series.min ?? lo)) - Y(Math.min(hi, series.max ?? hi)))}
              fill="var(--color-success-subtle)" />
          ) : null}
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={Y(v)} y2={Y(v)} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD.l - 6} y={Y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-muted)">{v}°</text>
            </g>
          ))}
          {dateTicks.map((d, i) => <text key={d} x={X(Date.parse(`${d}T12:00:00Z`))} y={H - 6} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} fontSize={11} fill="var(--color-muted)">{short(d)}</text>)}
          {pts.length > 1 && <polyline fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={pts.map((p) => `${X(t(p.at))},${Y(p.value)}`).join(" ")} />}
          {h && <line x1={X(t(h.at))} x2={X(t(h.at))} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-border-strong)" strokeWidth={1} />}
          {pts.map((p, i) => (
            <circle key={i} cx={X(t(p.at))} cy={Y(p.value)} r={hover === i ? 6 : 4} fill={p.out ? "var(--color-danger)" : "var(--color-accent)"} stroke="var(--color-surface)" strokeWidth={2} />
          ))}
        </svg>
        {h && (
          <div className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-md border border-border bg-surface px-2 py-1 text-xs shadow-sm"
            style={{ left: `${(X(t(h.at)) / W) * 100}%`, transform: X(t(h.at)) > W * 0.6 ? "translateX(calc(-100% - 8px))" : "translateX(8px)" }}>
            <div className="font-semibold">{h.value}{unit}{h.out ? " · outside the range" : ""}</div>
            <div className="text-muted">{time(h.at)} · {h.list}</div>
            {h.who && <div className="text-muted">{h.who}</div>}
            {h.note && <div>Note: {h.note}</div>}
          </div>
        )}
      </div>
      <details className="text-sm print:hidden">
        <summary className="cursor-pointer text-accent">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">{series.text} readings</caption>
          <thead><tr className="text-muted"><th className="py-1 font-normal">When</th><th className="py-1 font-normal">List</th><th className="py-1 text-right font-normal">Reading</th></tr></thead>
          <tbody>{pts.map((p, i) => <tr key={i} className="border-t border-border"><td className="py-1">{time(p.at)}</td><td className="py-1">{p.list}</td><td className={p.out ? "py-1 text-right font-semibold text-danger" : "py-1 text-right"}>{p.value}{unit}{p.out ? " (off)" : ""}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
