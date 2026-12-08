import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { embedFonts, measure, textRuns, cutWord, type Fonts } from "./fonts";
import { APP_NAME } from "@/lib/brand";

/**
 * Reports as a PDF: a cover with a short introduction, then each table on its own pages, with the
 * business's name (and logo) on top and the columns repeated on every page. US Letter.
 */
export type PdfColumn = { label: string; right?: boolean; width: number }; // widths are shares of the page width
export type PdfRow = { cells: string[]; bold?: boolean; indent?: number; muted?: boolean; rule?: boolean };
export type PdfTable = { title: string; subtitle?: string; columns: PdfColumn[]; rows: PdfRow[]; notes?: string[] };
export type PdfPack = {
  title: string;
  company: string;
  logo?: { bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null;
  intro: string[];
  tables: PdfTable[];
};

const INK = rgb(0.1, 0.11, 0.13);
const MUTED = rgb(0.4, 0.42, 0.46);
const RULE = rgb(0.85, 0.86, 0.88);
const W = 612, H = 792, M = 48;

const allText = (p: PdfPack) =>
  [p.title, p.company, ...p.intro, ...p.tables.flatMap((t) => [t.title, t.subtitle ?? "", ...t.columns.map((c) => c.label), ...t.rows.flatMap((r) => r.cells), ...(t.notes ?? [])])].join("");

export async function renderPackPdf(p: PdfPack): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${p.title}: ${p.company}`);
  pdf.setProducer(APP_NAME);
  const fonts = await embedFonts(pdf, allText(p));
  const { regular, bold } = fonts;
  const logo = p.logo
    ? await (p.logo.mime === "image/png" ? pdf.embedPng(p.logo.bytes) : pdf.embedJpg(p.logo.bytes)).catch(() => null)
    : null;

  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const text = (s: string, x: number, yy: number, o: { size?: number; font?: PDFFont; color?: typeof INK; right?: boolean } = {}) => {
    const size = o.size ?? 9, font = o.font ?? regular;
    let at = o.right ? x - measure(s, font, fonts, size) : x;
    for (const r of textRuns(s, font, fonts)) {
      page.drawText(r.text, { x: at, y: yy, size, font: r.font, color: o.color ?? INK });
      at += r.font.widthOfTextAtSize(r.text, size);
    }
  };
  const wrap = (s: string, font: PDFFont, size: number, width: number) => wrapText(s, font, fonts, size, width);

  // cover
  if (logo) {
    const k = Math.min(160 / logo.width, 56 / logo.height, 1);
    page.drawImage(logo, { x: M, y: y - logo.height * k + 10, width: logo.width * k, height: logo.height * k });
    y -= logo.height * k + 14;
  }
  for (const r of wrap(p.company, bold, 16, W - 2 * M)) { text(r, M, y, { size: 16, font: bold }); y -= 20; }
  for (const r of wrap(p.title, regular, 13, W - 2 * M)) { text(r, M, y, { size: 13, color: MUTED }); y -= 17; }
  y -= 12;
  for (const para of p.intro) {
    for (const r of wrap(para, regular, 10, W - 2 * M)) { text(r, M, y, { size: 10 }); y -= 14; }
    y -= 6;
  }

  for (const t of p.tables) {
    page = pdf.addPage([W, H]);
    y = H - M;
    const share = t.columns.reduce((s, c) => s + c.width, 0);
    const xs: number[] = [];
    let x = M;
    for (const c of t.columns) { xs.push(x); x += ((W - 2 * M) * c.width) / share; }
    const colW = (i: number) => (i + 1 < xs.length ? xs[i + 1] : W - M) - xs[i];
    const top = () => {
      text(`${p.company}`, M, y, { size: 8, color: MUTED });
      y -= 18;
      for (const r of wrap(t.title, bold, 13, W - 2 * M)) { text(r, M, y, { size: 13, font: bold }); y -= 16; }
      if (t.subtitle) { for (const r of wrap(t.subtitle, regular, 9, W - 2 * M)) { text(r, M, y, { color: MUTED }); y -= 12; } }
      y -= 8;
      t.columns.forEach((c, i) => text(c.label, c.right ? xs[i] + colW(i) - 4 : xs[i], y, { size: 8, font: bold, color: MUTED, right: c.right }));
      y -= 5;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: RULE });
      y -= 12;
    };
    top();
    for (const row of t.rows) {
      const font = row.bold ? bold : regular;
      const indent = (row.indent ?? 0) * 10;
      const cells = row.cells.map((c, i) => (t.columns[i]?.right ? [c] : wrap(c, font, 9, colW(i) - 8 - (i === 0 ? indent : 0))));
      const height = Math.max(...cells.map((c) => c.length)) * 11;
      if (y - height < M) { page = pdf.addPage([W, H]); y = H - M; top(); }
      if (row.rule) page.drawLine({ start: { x: M, y: y + 9 }, end: { x: W - M, y: y + 9 }, thickness: 0.5, color: RULE });
      cells.forEach((lines, i) => lines.forEach((l, k) => {
        const c = t.columns[i];
        text(l, c?.right ? xs[i] + colW(i) - 4 : xs[i] + (i === 0 ? indent : 0), y - k * 11, { font, color: row.muted ? MUTED : INK, right: c?.right });
      }));
      y -= height + 2;
    }
    if (t.notes?.length) {
      y -= 8;
      for (const n of t.notes) for (const r of wrap(n, regular, 8, W - 2 * M)) {
        if (y < M) { page = pdf.addPage([W, H]); y = H - M; }
        text(r, M, y, { size: 8, color: MUTED });
        y -= 10;
      }
    }
  }
  return pdf.save();
}

function wrapText(text: string, font: PDFFont, fonts: Fonts, size: number, width: number): string[] {
  const fits = (s: string) => measure(s, font, fonts, size) <= width;
  const out: string[] = [];
  for (const para of text.normalize("NFC").split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (fits(next)) { line = next; continue; }
      if (line) out.push(line);
      const pieces = fits(word) ? [word] : cutWord(word, font, fonts, size, width);
      out.push(...pieces.slice(0, -1));
      line = pieces[pieces.length - 1] ?? "";
    }
    out.push(line);
  }
  return out;
}
