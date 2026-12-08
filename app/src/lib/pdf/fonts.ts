import fs from "node:fs";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import subsetFont from "subset-font";
import type { PDFDocument, PDFFont } from "pdf-lib";

/**
 * Open fonts embedded in every sales PDF (SIL Open Font License, see fonts/OFL-*.txt):
 * Noto Sans for Latin, Greek, Cyrillic and Vietnamese, Noto Emoji (monochrome) for emoji.
 * Each is cut down (HarfBuzz, through subset-font) to the characters the document uses, so a PDF
 * carries a few kilobytes of font. pdf-lib's own subsetting drops glyphs from these fonts, so it's
 * off: pdf-lib embeds the already-small font as it is.
 * Not covered: Chinese, Japanese, Korean, and right-to-left scripts (pdf-lib can't lay those out);
 * those characters print as "?".
 */
const DIR = path.join(process.cwd(), "src", "lib", "pdf", "fonts");
let bytes: { regular: Buffer; bold: Buffer; emoji: Buffer } | null = null;
const files = () =>
  (bytes ??= {
    regular: fs.readFileSync(path.join(DIR, "NotoSans-Regular.ttf")),
    bold: fs.readFileSync(path.join(DIR, "NotoSans-Bold.ttf")),
    emoji: fs.readFileSync(path.join(DIR, "NotoEmoji-Regular.ttf")),
  });

export type Fonts = { regular: PDFFont; bold: PDFFont; emoji: PDFFont };

/** printable ASCII: every label the layout draws, plus "?" for characters no font has */
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");

/** embeds the fonts, cut down to `text` (everything the document will draw) plus ASCII */
export async function embedFonts(pdf: PDFDocument, text: string): Promise<Fonts> {
  pdf.registerFontkit(fontkit);
  const f = files();
  const chars = ASCII + [...new Set(Array.from(text.normalize("NFC")))].join("");
  const cut = (b: Buffer) => subsetFont(b, chars, { targetFormat: "truetype" });
  const [r, b, e] = await Promise.all([cut(f.regular), cut(f.bold), cut(f.emoji)]);
  // no ligatures: fontkit would draw "fi" as one glyph the cut-down font doesn't size right,
  // leaving a gap ("pro fit"), and measure() counts the letters one by one anyway
  const features = { liga: false, clig: false };
  const [regular, bold, emoji] = await Promise.all([
    pdf.embedFont(r, { subset: false, features }),
    pdf.embedFont(b, { subset: false, features }),
    pdf.embedFont(e, { subset: false, features }),
  ]);
  return { regular, bold, emoji };
}

const sets = new WeakMap<PDFFont, Set<number>>();
const has = (font: PDFFont, cp: number) => {
  let s = sets.get(font);
  if (!s) sets.set(font, (s = new Set(font.getCharacterSet())));
  return s.has(cp);
};

/** marks that belong to the character before them: joiners, variation selectors, skin tones, combining accents */
const attaches = (cp: number) =>
  cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x1f3fb && cp <= 0x1f3ff) || (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xe0020 && cp <= 0xe007f);

const VS16 = String.fromCodePoint(0xfe0f);

export type Run = { text: string; font: PDFFont };

/**
 * Splits text into runs, each drawn in one font: the letter font when it has the character,
 * else the emoji font (the emoji font first when a U+FE0F asks for it), else "?" in the letter
 * font. A joining mark stays with the character before it, and is dropped when that run's font
 * doesn't have it (so no empty box is drawn).
 */
export function textRuns(s: string, primary: PDFFont, fonts: Pick<Fonts, "emoji">): Run[] {
  const runs: Run[] = [];
  const push = (ch: string, font: PDFFont) => {
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += ch;
    else runs.push({ text: ch, font });
  };
  const chars = Array.from(s.normalize("NFC"));
  chars.forEach((ch, i) => {
    const cp = ch.codePointAt(0)!;
    const last = runs[runs.length - 1];
    if (attaches(cp) && last) {
      if (has(last.font, cp)) last.text += ch;
      return;
    }
    // U+FE0F after a character asks for its emoji form (a heart, a check mark), when there is one
    const wantsEmoji = chars[i + 1] === VS16 && has(fonts.emoji, cp);
    if (has(primary, cp) && !wantsEmoji) push(ch, primary);
    else if (has(fonts.emoji, cp)) push(ch, fonts.emoji);
    else push("?", primary);
  });
  return runs;
}

/**
 * Width at size 1 of one unit (a character with its marks, or a joined emoji sequence), cached.
 * pdf-lib lays out a whole string through fontkit for every width it's asked for, which made
 * wrapping a long unbroken description take minutes (BUG-030). Measuring unit by unit is what the
 * PDF draws, joined emoji included, and each distinct unit is laid out only once.
 */
const widths = new WeakMap<PDFFont, Map<string, number>>();
function charWidth(font: PDFFont, ch: string): number {
  let m = widths.get(font);
  if (!m) widths.set(font, (m = new Map()));
  let w = m.get(ch);
  if (w === undefined) m.set(ch, (w = font.widthOfTextAtSize(ch, 1)));
  return w;
}

export function measure(s: string, primary: PDFFont, fonts: Pick<Fonts, "emoji">, size: number): number {
  let w = 0;
  for (const r of textRuns(s, primary, fonts)) for (const u of units(r.text)) w += charWidth(r.font, u);
  return w * size;
}

/** a character with the marks that attach to it, and anything a zero-width joiner joins on */
function units(text: string): string[] {
  const out: string[] = [];
  let joinNext = false;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (out.length && (attaches(cp) || joinNext)) out[out.length - 1] += ch;
    else out.push(ch);
    joinNext = cp === 0x200d;
  }
  return out;
}

/** splits a word too wide for the column into pieces that fit, in one pass; never inside an emoji sequence */
export function cutWord(word: string, primary: PDFFont, fonts: Pick<Fonts, "emoji">, size: number, width: number): string[] {
  const out: string[] = [];
  let piece = "";
  let w = 0;
  for (const r of textRuns(word, primary, fonts)) {
    for (const u of units(r.text)) {
      const uw = charWidth(r.font, u) * size;
      if (piece && w + uw > width) { out.push(piece); piece = ""; w = 0; }
      piece += u;
      w += uw;
    }
  }
  if (piece) out.push(piece);
  return out;
}
