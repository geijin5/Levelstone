"use client";
import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/** a month at a time: booked days marked and not pickable, open days pick the event's date */
export function BookedCalendar({ today, booked, value, onPick }: { today: string; booked: string[]; value: string; onPick: (iso: string) => void }) {
  const full = React.useMemo(() => new Set(booked), [booked]);
  const [ym, setYm] = React.useState(() => (value || today).slice(0, 7));
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = first.getUTCDay();
  const label = first.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const move = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setYm(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`); };
  const canBack = ym > today.slice(0, 7);
  const bookedHere = booked.filter((d) => d.startsWith(ym)).length;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3" role="group" aria-label="Open and booked dates">
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => move(-1)} disabled={!canBack} aria-label="Earlier month" className="rounded p-2 disabled:opacity-30 hover:bg-surface-sunken"><ChevronLeft aria-hidden className="size-4" /></button>
        <span className="text-sm font-semibold" aria-live="polite">{label}{bookedHere ? <span className="sr-only">, {bookedHere} booked</span> : null}</span>
        <button type="button" onClick={() => move(1)} aria-label="Later month" className="rounded p-2 hover:bg-surface-sunken"><ChevronRight aria-hidden className="size-4" /></button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {DOW.map((d) => <span key={d} aria-hidden className="text-muted">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} aria-hidden />)}
        {Array.from({ length: days }, (_, i) => {
          const iso = `${ym}-${pad(i + 1)}`, past = iso < today, isBooked = full.has(iso), picked = iso === value;
          const name = new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
          return (
            <button key={iso} type="button" disabled={past || isBooked} onClick={() => onPick(iso)} aria-pressed={picked}
              aria-label={`${name}${isBooked ? ", booked" : past ? "" : ", open"}`}
              className={`flex min-h-10 flex-col items-center justify-center rounded-md text-sm ${picked ? "bg-accent font-semibold text-on-accent" : isBooked ? "bg-surface-sunken text-muted line-through" : past ? "text-muted opacity-40" : "hover:bg-accent-subtle"}`}>
              {i + 1}{isBooked && <span aria-hidden className="text-[10px] leading-none no-underline">Booked</span>}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted">Crossed-out days are booked. Pick an open day, or type a date below.</p>
    </div>
  );
}
