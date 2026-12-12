import { BRAND_COLORS as C } from "@/lib/brand";

/** the logo, the same three stacked stones as icon.svg, for pictures drawn with ImageResponse */
export function Stones({ unit, square }: { unit: number; square?: boolean }) {
  const stone = (w: number, opacity: number) => (
    <div style={{ width: w * unit, height: 5 * unit, borderRadius: 2.5 * unit, background: C.onAccent, opacity, marginTop: unit }} />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 32 * unit, height: 32 * unit, borderRadius: square ? 0 : 7 * unit, background: C.accent }}>
      {stone(9, 0.7)}
      {stone(14, 0.85)}
      {stone(18, 1)}
    </div>
  );
}
