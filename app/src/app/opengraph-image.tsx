import { ImageResponse } from "next/og";
import { APP_NAME, BRAND_COLORS as C } from "@/lib/brand";

/**
 * The picture a shared link shows (1200×630), until a designer's version replaces it
 * (replica/brand.md, logo brief). The same three stacked stones as icon.svg, the name and the
 * landing page's headline. Colours from BRAND_COLORS, because this renders outside the CSS.
 */
export const alt = `${APP_NAME}: bookkeeping that stays where you left it`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

function Stones({ unit }: { unit: number }) {
  const stone = (w: number, opacity: number) => (
    <div style={{ width: w * unit, height: 5 * unit, borderRadius: 2.5 * unit, background: C.onAccent, opacity, marginTop: unit }} />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 32 * unit, height: 32 * unit, borderRadius: 7 * unit, background: C.accent }}>
      {stone(9, 0.7)}
      {stone(14, 0.85)}
      {stone(18, 1)}
    </div>
  );
}

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: 72, background: C.accentSubtle, color: C.ink }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <Stones unit={3} />
          <div style={{ fontSize: 56, fontWeight: 700 }}>{APP_NAME}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.1, maxWidth: 960 }}>Bookkeeping that stays where you left it.</div>
          <div style={{ fontSize: 32, color: C.muted }}>No ads, no upgrade popups, nothing sent unless you send it.</div>
        </div>
      </div>
    ),
    size,
  );
}
