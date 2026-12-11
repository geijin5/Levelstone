import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { cutWord, embedFonts, measure, textRuns, type Fonts } from "./fonts";
import { APP_NAME } from "@/lib/brand";

/** what a sales document PDF shows; built by the caller from the transaction (and the company) */
export type DocPdf = {
  kind: "Invoice" | "Estimate" | "Sales receipt" | "Credit memo" | "Payment receipt" | "Statement" | "Purchase order";
  number: string | null;
  company: { name: string; address: string[]; email?: string | null; phone?: string | null; logo?: { bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null };
  customer: { name: string; address: string[] };
  date: string;          // already formatted for display
  dueDate?: string | null;
  terms?: string | null;
  lines: { description: string; qty: string; rate: string; amount: string }[];
  total: string;
  paid?: string | null;  // payments and credits applied
  balance?: string | null;
  message?: string | null;
  status?: string | null; // "PAID", "VOID", "DRAFT"
  /** the heading over the customer ("Bill to" when not given) */
  partyLabel?: string;
  /** the line table's column headings, when they aren't Description, Qty, Rate, Amount */
  columns?: [string, string, string, string];
  /** more facts under Number and Date (payment method, reference) */
  facts?: [string, string][];
  /** the totals block, in place of Total, Paid and Balance due */
  totals?: { label: string; value: string; strong?: boolean }[];
  /** the business's invoice style (services/doc-style.ts); plain greys when not given */
  style?: import("@/lib/services/doc-style").DocStyle;
};

/** "#rrggbb" → a pdf-lib colour; null for anything else */
function hexColor(hex: string | null | undefined) {
  const m = hex?.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255) : null;
}

// Ink and rules in greys only: the PDF carries no brand colour until /replica-brand picks one.
const INK = rgb(0.1, 0.11, 0.13);
const MUTED = rgb(0.4, 0.42, 0.46);
const RULE = rgb(0.85, 0.86, 0.88);

/** splits text into lines that fit `width`; a word longer than the column is cut, never run off the page */
function wrap(text: string, font: PDFFont, fonts: Fonts, size: number, width: number): string[] {
  const fits = (t: string) => measure(t, font, fonts, size) <= width;
  const out: string[] = [];
  for (const para of text.normalize("NFC").split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (fits(next)) { line = next; continue; }
      if (line) out.push(line);
      // a word wider than the column is cut into pieces that fit, never run off the page
      const pieces = fits(word) ? [word] : cutWord(word, font, fonts, size, width);
      out.push(...pieces.slice(0, -1));
      line = pieces[pieces.length - 1] ?? "";
    }
    out.push(line);
  }
  return out;
}

/** every string in the document's data, so the fonts can be cut down to what's drawn */
const allText = (v: unknown): string =>
  typeof v === "string" ? v : Array.isArray(v) ? v.map(allText).join("") : v && typeof v === "object" ? Object.values(v).map(allText).join("") : "";

export async function renderDocPdf(d: DocPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${d.kind}${d.number ? ` ${d.number}` : ""} from ${d.company.name}`);
  pdf.setProducer(APP_NAME);
  const fonts = await embedFonts(pdf, allText({ ...d, company: { ...d.company, logo: null } })); // the logo's bytes aren't text
  const { regular, bold } = fonts;
  const st = d.style;
  const ACCENT = hexColor(st?.accent);
  const W = 612, H = 792, M = 48; // US Letter, 2/3 inch margins
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;

  const text = (s: string, x: number, yy: number, o: { size?: number; font?: PDFFont; color?: typeof INK; right?: boolean } = {}) => {
    const size = o.size ?? 10, font = o.font ?? regular;
    let at = o.right ? x - measure(s, font, fonts, size) : x;
    for (const r of textRuns(s, font, fonts)) {
      page.drawText(r.text, { x: at, y: yy, size, font: r.font, color: o.color ?? INK });
      at += r.font.widthOfTextAtSize(r.text, size);
    }
  };
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M; };

  // header: company left, document title right. The left-hand blocks wrap short of the right-hand
  // column, so a long name or address never runs over the title or the facts (BUG-032).
  const LEFT = W - M - 150 - 8 - M;
  text(d.kind.toUpperCase(), W - M, y, { size: 18, font: bold, right: true, color: ACCENT ?? INK });
  // the business's logo above its name, scaled to fit 160 × 56 pt without stretching; one that
  // can't be drawn is left out rather than stopping the PDF
  const logo = st?.showLogo === false ? null : d.company.logo;
  if (logo) {
    try {
      const img = logo.mime === "image/png" ? await pdf.embedPng(logo.bytes) : await pdf.embedJpg(logo.bytes);
      const s = Math.min(160 / img.width, 56 / img.height, 1);
      const w = img.width * s, h = img.height * s;
      page.drawImage(img, { x: M, y: y + 14 - h, width: w, height: h });
      y -= h + 6;
    } catch { /* drawn without it */ }
  }
  const nameRows = wrap(d.company.name, bold, fonts, 14, LEFT);
  nameRows.forEach((r, i) => { text(r, M, y, { size: 14, font: bold }); y -= i === nameRows.length - 1 ? 16 : 17; });
  for (const l of [...(st?.showAddress === false ? [] : d.company.address), ...(st?.showContact === false ? [] : [d.company.email ?? "", d.company.phone ?? ""])].filter(Boolean)) {
    for (const r of wrap(l, regular, fonts, 10, LEFT)) { text(r, M, y, { color: MUTED }); y -= 12; }
  }
  if (d.status) text(d.status, W - M, H - M - 24, { size: 12, font: bold, color: MUTED, right: true });

  // bill to + facts
  y -= 16;
  const top = y;
  text(d.partyLabel ?? (d.kind === "Credit memo" ? "Credit to" : "Bill to"), M, y, { size: 8, font: bold, color: MUTED });
  y -= 13;
  for (const l of [d.customer.name, ...d.customer.address]) for (const r of wrap(l, regular, fonts, 10, LEFT)) { text(r, M, y); y -= 12; }
  const facts: [string, string][] = [
    ["Number", d.number ?? ""], ["Date", d.date],
    ...(d.terms && st?.showTerms !== false ? [["Terms", d.terms] as [string, string]] : []),
    ...(d.dueDate ? [["Due", d.dueDate] as [string, string]] : []),
    ...(d.facts ?? []),
  ].filter(([, v]) => v) as [string, string][];
  let fy = top;
  for (const [k, v] of facts) { text(k, W - M - 150, fy, { color: MUTED }); text(v, W - M, fy, { right: true }); fy -= 13; }
  y = Math.min(y, fy) - 20;

  // line table
  const cols = { desc: M, qty: W - M - 190, rate: W - M - 95, amount: W - M };
  // a plain invoice (Qty and Rate hidden) only for the usual columns; a receipt or statement keeps its own
  const plain = st?.showQtyRate === false && !d.columns;
  const header = () => {
    page.drawLine({ start: { x: M, y: y + 12 }, end: { x: W - M, y: y + 12 }, thickness: ACCENT ? 2 : 0.75, color: ACCENT ?? RULE });
    const [c1, c2, c3, c4] = d.columns ?? (plain ? ["Description", "", "", "Amount"] : ["Description", "Qty", "Rate", "Amount"]);
    text(c1, cols.desc, y, { size: 8, font: bold, color: MUTED });
    text(c2, cols.qty, y, { size: 8, font: bold, color: MUTED, right: true });
    text(c3, cols.rate, y, { size: 8, font: bold, color: MUTED, right: true });
    text(c4, cols.amount, y, { size: 8, font: bold, color: MUTED, right: true });
    y -= 8;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: RULE });
    y -= 14;
  };
  header();
  for (const l of d.lines) {
    const rows = wrap(l.description || "", regular, fonts, 10, plain ? cols.amount - 110 - M : cols.qty - 60 - M);
    if (y - rows.length * 12 < M + 90) { newPage(); header(); }
    if (!plain) {
      text(l.qty, cols.qty, y, { right: true });
      text(l.rate, cols.rate, y, { right: true });
    }
    text(l.amount, cols.amount, y, { right: true });
    for (const r of rows) { text(r, cols.desc, y); y -= 12; }
    y -= 4;
  }
  page.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.75, color: RULE });

  // totals
  y -= 12;
  if (y < M + 80) newPage();
  const totals: [string, string, boolean][] = d.totals ? d.totals.map((x) => [x.label, x.value, !!x.strong]) : [["Total", d.total, !d.balance]];
  if (!d.totals && d.paid) totals.push(["Paid", d.paid, false]);
  if (!d.totals && d.balance) totals.push([d.kind === "Credit memo" ? "Credit left" : "Balance due", d.balance, true]);
  for (const [k, v, strong] of totals) {
    // a long label moves left so it never runs into a large amount
    const sz = strong ? 12 : 10, f = strong ? bold : regular;
    text(k, Math.min(W - M - 150, W - M - measure(v, f, fonts, sz) - 16 - measure(k, f, fonts, sz)), y, { font: f, size: sz, color: strong && ACCENT ? ACCENT : INK });
    text(v, W - M, y, { font: strong ? bold : regular, size: strong ? 12 : 10, right: true });
    y -= strong ? 18 : 14;
  }

  if (d.message) {
    y -= 10;
    for (const r of wrap(d.message, regular, fonts, 10, W - 2 * M)) {
      if (y < M) newPage();
      text(r, M, y, { color: MUTED });
      y -= 12;
    }
  }
  if (st?.footer) {
    y -= 16;
    if (ACCENT) { if (y < M + 10) newPage(); page.drawLine({ start: { x: M, y: y + 8 }, end: { x: M + 60, y: y + 8 }, thickness: 2, color: ACCENT }); y -= 6; }
    for (const para of st.footer.split(/\r?\n/)) {
      for (const r of wrap(para, regular, fonts, 9, W - 2 * M)) {
        if (y < M) newPage();
        text(r, M, y, { size: 9, color: MUTED });
        y -= 11;
      }
    }
  }
  return pdf.save();
}
