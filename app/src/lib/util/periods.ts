/** date-range presets, computed from the company's today and fiscal year start (no server clock) */
export type Preset = "this-month" | "last-month" | "this-quarter" | "this-fy" | "last-fy" | "custom";
export const PRESETS: { key: Preset; label: string }[] = [
  { key: "this-month", label: "This month" },
  { key: "last-month", label: "Last month" },
  { key: "this-quarter", label: "This quarter" },
  { key: "this-fy", label: "This fiscal year" },
  { key: "last-fy", label: "Last fiscal year" },
  { key: "custom", label: "Custom" },
];

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const endOfMonth = (y: number, m: number) => iso(y, m + 1, 0);

export function rangeFor(preset: Preset, today: string, fyStartMonth: number): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  switch (preset) {
    case "this-month": return { from: iso(y, m, 1), to: endOfMonth(y, m) };
    case "last-month": return { from: iso(y, m - 1, 1), to: endOfMonth(y, m - 1) };
    case "this-quarter": { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: iso(y, q, 1), to: endOfMonth(y, q + 2) }; }
    case "last-fy": case "this-fy": {
      const startYear = (m >= fyStartMonth ? y : y - 1) - (preset === "last-fy" ? 1 : 0);
      return { from: iso(startYear, fyStartMonth, 1), to: iso(startYear + 1, fyStartMonth, 0) };
    }
    default: return { from: iso(y, m, 1), to: today };
  }
}

/** a real calendar day between years 1900 and 2199 (Date.parse alone accepts 2026-02-30) */
export const isIsoDate = (s: unknown): s is string => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (y < 1900 || y > 2199) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

export const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
