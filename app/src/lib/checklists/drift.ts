import type { ReadingSeries } from "@/lib/services/checklists";

const shift = (iso: string, days: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const avg = (l: number[]) => l.reduce((x, y) => x + y, 0) / l.length;

/** how much warmer (or colder) the last 7 days have been than the days before: a freezer slowly failing */
export function drift(s: Pick<ReadingSeries, "readings">, today: string): number | null {
  const recent = s.readings.filter((r) => r.day > shift(today, -7)).map((r) => r.value);
  const before = s.readings.filter((r) => r.day <= shift(today, -7)).map((r) => r.value);
  if (recent.length < 3 || before.length < 5) return null;
  return Math.round((avg(recent) - avg(before)) * 10) / 10;
}
