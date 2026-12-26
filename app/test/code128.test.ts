import { describe, expect, it } from "vitest";
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from "@zxing/library";
import { CODE128_PATTERNS, code128Values, code128Widths } from "@/lib/stock/code128";
import { labelSvg } from "@/lib/stock/label";

/** draws the bars into a picture and reads it back with the same library the scanner uses */
function readBack(text: string): string {
  const widths = code128Widths(text);
  const scale = 3, quiet = 15, h = 40;
  const row: number[] = Array(quiet * scale).fill(255);
  widths.forEach((w, i) => row.push(...Array(w * scale).fill(i % 2 === 0 ? 0 : 255)));
  row.push(...Array(quiet * scale).fill(255));
  const px = new Uint8ClampedArray(row.length * h);
  for (let y = 0; y < h; y++) px.set(row, y * row.length);
  const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]], [DecodeHintType.TRY_HARDER, true]]);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(px, row.length, h)))).getText();
}

describe("Code 128", () => {
  it("has every symbol eleven modules wide, and the stop thirteen", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((p, i) => expect([...p].reduce((a, b) => a + Number(b), 0), String(i)).toBe(i === 106 ? 13 : 11));
  });

  it("reads back exactly what was drawn", () => {
    for (const t of ["LS000123", "LS0001234", "A", "12", "123", "0123456789012", "Red Bull 8.4oz", "x1y22z333w4444", "!~ {}[]"]) expect(readBack(t), t).toBe(t);
  });

  it("packs digits two to a symbol", () => {
    expect(code128Values("LS000123")).toHaveLength(1 + 2 + 1 + 3 + 1); // start, L, S, to C, 00 01 23, check
    expect(code128Values("12345678")).toHaveLength(1 + 4 + 1);
  });

  it("refuses what it can't draw", () => {
    expect(() => code128Values("")).toThrow();
    expect(() => code128Values("café")).toThrow();
  });

  it("puts the name, bars and code on a label of the size asked", () => {
    const s = labelSvg({ name: "Vanilla <tub>", code: "LS000001", detail: "Use by 01/08", w: 50, h: 25 });
    expect(s).toContain('width="50mm" height="25mm"');
    expect(s).toContain("Vanilla &lt;tub&gt;");
    expect(s).toContain("Use by 01/08");
    expect(s.match(/<rect /g)!.length).toBeGreaterThan(20);
  });
});
