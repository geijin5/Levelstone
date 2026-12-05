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
  const [regular, bold, emoji] = await Promise.all([
    pdf.embedFont(r, { subset: false }),
    pdf.embedFont(b, { subset: false }),
    pdf.embedFont(e, { subset: false }),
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

export function measure(s: string, primary: PDFFont, fonts: Pick<Fonts, "emoji">, size: number): number {
  return textRuns(s, primary, fonts).reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);
}
