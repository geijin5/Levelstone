/**
 * Code 128 barcodes, drawn as bar widths. Code set B for letters, switching to C for runs of
 * digits (two digits a symbol), so "LS000123" fits on a small label. Pure: browser and server.
 */
const P = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
  "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 " +
  "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 " +
  "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");
export const CODE128_PATTERNS = P;
const START_B = 104, START_C = 105, TO_B = 100, TO_C = 99, STOP = 106;

export const isPrintable = (s: string) => s.length > 0 && s.length <= 48 && /^[\x20-\x7e]+$/.test(s);

/** the symbol values, start to checksum (no stop) */
export function code128Values(text: string): number[] {
  if (!isPrintable(text)) throw new Error("Code 128 here takes 1 to 48 printable characters");
  const digitsAt = (i: number) => { let n = 0; while (i + n < text.length && /\d/.test(text[i + n])) n++; return n; };
  const out: number[] = [];
  let set: "B" | "C";
  let i = 0;
  // C pays off for 4 or more digits (or a string that is only an even run of digits)
  const runC = (n: number, atStart: boolean, atEnd: boolean) => n >= (atStart && atEnd ? 2 : atStart || atEnd ? 4 : 6);
  const first = digitsAt(0);
  if (runC(first, true, first === text.length) && first % 2 === 0) { set = "C"; out.push(START_C); }
  else { set = "B"; out.push(START_B); }
  while (i < text.length) {
    if (set === "C") {
      if (digitsAt(i) >= 2) { out.push(Number(text.slice(i, i + 2))); i += 2; continue; }
      set = "B"; out.push(TO_B);
    }
    const n = digitsAt(i);
    if (n >= 4 && runC(n, false, i + n === text.length)) {
      // an odd run: one digit in B first, the rest in pairs
      if (n % 2 === 1) { out.push(text.charCodeAt(i) - 32); i++; }
      set = "C"; out.push(TO_C);
      continue;
    }
    out.push(text.charCodeAt(i) - 32);
    i++;
  }
  out.push(out.reduce((sum, v, k) => sum + v * (k || 1), 0) % 103);
  return out;
}

/** bar and space widths in modules, starting with a bar, stop included (no quiet zones) */
export function code128Widths(text: string): number[] {
  return [...code128Values(text), STOP].flatMap((v) => [...P[v]].map(Number));
}
