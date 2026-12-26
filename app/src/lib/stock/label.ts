import { code128Widths } from "./code128";

/** Label sizes Nelko printers take (mm), and any other. */
export const LABEL_SIZES = [
  { key: "50x25", w: 50, h: 25, name: "2 × 1 in (50 × 25 mm)" },
  { key: "50x30", w: 50, h: 30, name: "50 × 30 mm" },
  { key: "40x30", w: 40, h: 30, name: "40 × 30 mm" },
  { key: "57x32", w: 57, h: 32, name: "2.25 × 1.25 in (57 × 32 mm)" },
  { key: "40x14", w: 40, h: 14, name: "40 × 14 mm (P21 and D-series tape)" },
  { key: "76x51", w: 76, h: 51, name: "3 × 2 in (76 × 51 mm)" },
  { key: "102x152", w: 102, h: 152, name: "4 × 6 in (102 × 152 mm)" },
] as const;

export type LabelSpec = {
  name: string;
  code: string;
  /** a second line, e.g. "Made 12/25 · Use by 01/08" */
  detail?: string | null;
  w: number; h: number; // mm
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * One label as an SVG, in millimetres: the name, the barcode and the code under it, black on white
 * for a thermal printer. The bars are drawn on whole printer dots (203 dpi) so every scanner reads them.
 */
export function labelSvg(l: LabelSpec, dpi = 203): string {
  const widths = code128Widths(l.code);
  const modules = widths.reduce((a, b) => a + b, 0) + 20; // 10-module quiet zone each side
  const dot = 25.4 / dpi;
  const pad = Math.min(2, l.h * 0.08);
  // the widest whole number of dots a module can be and still fit
  const perModule = Math.max(1, Math.floor((l.w - 2 * pad) / dot / modules));
  const m = perModule * dot;
  const barsW = modules * m;
  const tall = l.h < 20; // tape: name beside nothing, one small line of text
  const nameSize = Math.min(l.h * (tall ? 0.22 : 0.16), 6);
  const codeSize = Math.min(l.h * 0.1, 3.2);
  const detailSize = Math.min(l.h * 0.1, 3.2);
  let y = pad + nameSize * 0.85;
  const parts: string[] = [];
  const maxChars = Math.floor((l.w - 2 * pad) / (nameSize * 0.55));
  const name = l.name.length > maxChars ? `${l.name.slice(0, Math.max(1, maxChars - 1))}…` : l.name;
  parts.push(`<text x="${l.w / 2}" y="${y.toFixed(2)}" font-size="${nameSize.toFixed(2)}" font-weight="700" text-anchor="middle">${esc(name)}</text>`);
  const bottom = l.h - pad - codeSize - (l.detail && !tall ? detailSize * 1.25 : 0);
  const barTop = y + nameSize * 0.35;
  const barH = Math.max(3, bottom - barTop - codeSize * 0.3);
  let x = (l.w - barsW) / 2 + 10 * m;
  widths.forEach((w, i) => {
    if (i % 2 === 0) parts.push(`<rect x="${x.toFixed(3)}" y="${barTop.toFixed(2)}" width="${(w * m).toFixed(3)}" height="${barH.toFixed(2)}"/>`);
    x += w * m;
  });
  y = barTop + barH + codeSize * 1.05;
  parts.push(`<text x="${l.w / 2}" y="${y.toFixed(2)}" font-size="${codeSize.toFixed(2)}" text-anchor="middle" letter-spacing="0.3">${esc(l.code)}</text>`);
  if (l.detail && !tall) {
    y += detailSize * 1.25;
    parts.push(`<text x="${l.w / 2}" y="${y.toFixed(2)}" font-size="${detailSize.toFixed(2)}" text-anchor="middle">${esc(l.detail)}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l.w}mm" height="${l.h}mm" viewBox="0 0 ${l.w} ${l.h}" font-family="Arial, Helvetica, sans-serif" shape-rendering="crispEdges">`
    + `<rect width="100%" height="100%" fill="white"/><g fill="black">${parts.join("")}</g></svg>`;
}
