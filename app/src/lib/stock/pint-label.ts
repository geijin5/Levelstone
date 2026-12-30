/**
 * A take-home label for a pint or quart: the flavor, the size, the ingredients, the allergens it
 * contains (and may contain), the made-on and use-by dates, how to keep it, and who made it and where.
 * Black on white, drawn in millimetres for a Nelko thermal printer. Text shrinks until it all fits.
 */
export type PintLabelSpec = {
  name: string;
  size: string;                 // "1 pint (16 fl oz) 473 mL"
  ingredients: string | null;
  contains: string[];           // allergen names
  mayContain: string[];
  made: string | null;          // "12/29"
  useBy: string | null;
  keep: string | null;          // "Keep frozen"
  maker: string;                // "Made by Miller's Workz, Anaconda, MT"
  w: number; h: number;         // mm
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** words into lines no wider than `chars` characters */
export function wrap(text: string, chars: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (word.length > chars) {   // one long word: break it
      if (line) { out.push(line); line = ""; }
      for (let i = 0; i < word.length; i += chars) out.push(word.slice(i, i + chars));
      line = out.pop()!;
      continue;
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= chars) line += ` ${word}`;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out;
}

type Block = { text: string; bold?: boolean; scale: number; center?: boolean };

export function pintLabelSvg(l: PintLabelSpec): string {
  const pad = Math.max(1.5, Math.min(3, l.w * 0.04));
  const width = l.w - 2 * pad;
  const blocks: Block[] = [
    { text: l.name, bold: true, scale: 1.9, center: true },
    { text: l.size, scale: 1.05, center: true },
    ...(l.ingredients ? [{ text: `Ingredients: ${l.ingredients}`, scale: 1 }] : []),
    ...(l.contains.length ? [{ text: `Contains: ${l.contains.join(", ")}.`, bold: true, scale: 1 }] : []),
    ...(l.mayContain.length ? [{ text: `May contain: ${l.mayContain.join(", ")}.`, scale: 1 }] : []),
    ...(l.made || l.useBy ? [{ text: [l.made ? `Made ${l.made}` : null, l.useBy ? `Best by ${l.useBy}` : null].filter(Boolean).join(" · "), bold: true, scale: 1.05, center: true }] : []),
    ...(l.keep ? [{ text: l.keep, scale: 1, center: true }] : []),
    { text: l.maker, scale: 0.9, center: true },
  ];
  // the biggest base size (mm) at which every line fits the label's height
  const layout = (base: number) => {
    const lines: { text: string; size: number; bold: boolean; center: boolean; block: number }[] = [];
    for (const [k, b] of blocks.entries()) {
      const size = base * b.scale;
      const chars = Math.max(4, Math.floor(width / (size * (b.bold ? 0.56 : 0.52))));
      for (const t of wrap(b.text, chars)) lines.push({ text: t, size, bold: !!b.bold, center: !!b.center, block: k });
    }
    const height = lines.reduce((h, x) => h + x.size * 1.18, 0) + (blocks.length - 1) * base * 0.35;
    return { lines, height };
  };
  let base = Math.min(4, l.h / 8);
  let fit = layout(base);
  while (fit.height > l.h - 2 * pad && base > 1.1) { base -= 0.05; fit = layout(base); }

  const parts: string[] = [];
  let y = pad;
  for (const [i, x] of fit.lines.entries()) {
    if (i > 0 && x.block !== fit.lines[i - 1].block) y += base * 0.35;
    y += x.size * 0.95;
    parts.push(`<text x="${x.center ? l.w / 2 : pad}" y="${y.toFixed(2)}" font-size="${x.size.toFixed(2)}"${x.bold ? ' font-weight="700"' : ""}${x.center ? ' text-anchor="middle"' : ""}>${esc(x.text)}</text>`);
    y += x.size * 0.23;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l.w}mm" height="${l.h}mm" viewBox="0 0 ${l.w} ${l.h}" font-family="Arial, Helvetica, sans-serif">`
    + `<rect width="100%" height="100%" fill="white"/><g fill="black">${parts.join("")}</g></svg>`;
}
