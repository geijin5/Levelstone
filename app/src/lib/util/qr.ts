/**
 * A small QR code maker: text in, a grid of dark squares out. Only what a sign-in code needs: byte
 * mode, medium error correction, versions 1 to 10 (up to 213 bytes). ISO/IEC 18004.
 */

/** per version: check bytes per block, then [blocks, data bytes in each] */
const BLOCKS: [number, [number, number][]][] = [
  [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]], [24, [[2, 43]]],
  [16, [[4, 27]]], [18, [[4, 31]]], [22, [[2, 38], [2, 39]]], [22, [[3, 36], [2, 37]]], [26, [[4, 43], [1, 44]]],
];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
export const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

// GF(256) with the QR polynomial
const EXP: number[] = [], LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** Reed-Solomon check bytes for one block */
function checkBytes(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i];
    if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); });
  }
  return rest.slice(data.length);
}

/** the remainder of value · x^bits by a generator: the check bits on the format and version marks */
function bch(value: number, bits: number, gen: number): number {
  let v = value << bits;
  const top = 31 - Math.clz32(gen);
  while (v && 31 - Math.clz32(v) >= top) v ^= gen << (31 - Math.clz32(v) - top);
  return (value << bits) | v;
}

type Grid = (boolean | null)[][];

function draw(version: number, stream: number[], mask: number): boolean[][] {
  const size = version * 4 + 17;
  const g: Grid = Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null));
  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      if (r0 + r < 0 || c0 + c < 0 || r0 + r >= size || c0 + c >= size) continue;
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      g[r0 + r][c0 + c] = ring !== 2 && ring !== 4;
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (const r of ALIGN[version - 1]) for (const c of ALIGN[version - 1]) {
    if (g[r][c] != null) continue; // a finder is there
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) g[r + i][c + j] = Math.max(Math.abs(i), Math.abs(j)) !== 1;
  }
  for (let i = 8; i < size - 8; i++) { g[6][i] ??= i % 2 === 0; g[i][6] ??= i % 2 === 0; }
  // format: medium correction (00) and the mask, written twice
  const format = bch(mask, 10, 0x537) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const on = ((format >> i) & 1) === 1;
    g[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = on;
    g[8][i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i] = on;
  }
  g[size - 8][8] = true;
  if (version >= 7) {
    const v = bch(version, 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const on = ((v >> i) & 1) === 1, a = Math.floor(i / 3), b = size - 11 + (i % 3);
      g[a][b] = on; g[b][a] = on;
    }
  }
  // the data, two columns at a time from the right, up then down
  let n = 0, up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--; // the timing column
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) {
        if (g[r][c] != null) continue;
        const bit = n < stream.length * 8 && ((stream[n >> 3] >> (7 - (n & 7))) & 1) === 1;
        n++;
        g[r][c] = bit !== MASKS[mask](r, c);
      }
    }
    up = !up;
  }
  return g as boolean[][];
}

/** how hard a grid is to scan: long runs, solid blocks, finder look-alikes, too dark or too light */
function penalty(g: boolean[][]): number {
  const size = g.length;
  let p = 0, dark = 0;
  const lines = [...g, ...g.map((_, c) => g.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else { if (run >= 5) p += run - 2; run = 1; }
    }
    const text = line.map((x) => (x ? "1" : "0")).join("");
    for (const look of ["10111010000", "00001011101"]) for (let i = text.indexOf(look); i >= 0; i = text.indexOf(look, i + 1)) p += 40;
  }
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
    if (g[r][c]) dark++;
    if (r + 1 < size && c + 1 < size && g[r][c] === g[r][c + 1] && g[r][c] === g[r + 1][c] && g[r][c] === g[r + 1][c + 1]) p += 3;
  }
  return p + Math.floor(Math.abs((dark / (size * size)) * 100 - 50) / 5) * 10;
}

/** rows of dark (true) and light squares, without the white border it needs around it */
export function qrGrid(text: string, forceMask?: number): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const version = BLOCKS.findIndex(([, groups], i) => bytes.length + (i + 1 >= 10 ? 3 : 2) <= groups.reduce((s, [n, d]) => s + n * d, 0)) + 1;
  if (!version) throw new Error("too long for a QR code");
  const [ec, groups] = BLOCKS[version - 1];
  const room = groups.reduce((s, [n, d]) => s + n * d, 0);
  // byte mode (0100), the length, the bytes, then padding
  let bits = "0100" + bytes.length.toString(2).padStart(version >= 10 ? 16 : 8, "0") + bytes.map((b) => b.toString(2).padStart(8, "0")).join("");
  bits += "0".repeat(Math.min(4, room * 8 - bits.length));
  bits += "0".repeat((8 - (bits.length % 8)) % 8);
  const data = (bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < room; i++) data.push(i % 2 ? 0x11 : 0xec);
  const blocks: number[][] = [];
  let at = 0;
  for (const [n, d] of groups) for (let i = 0; i < n; i++) { blocks.push(data.slice(at, at + d)); at += d; }
  const checks = blocks.map((b) => checkBytes(b, ec));
  const stream: number[] = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) stream.push(b[i]);
  for (let i = 0; i < ec; i++) for (const c of checks) stream.push(c[i]);
  if (forceMask != null) return draw(version, stream, forceMask);
  return MASKS.map((_, m) => draw(version, stream, m)).reduce((best, g) => (penalty(g) < penalty(best) ? g : best));
}

/** the same as one SVG path, a unit per square, inside a border of `quiet` squares */
export function qrPath(text: string, quiet = 4): { path: string; size: number } {
  const g = qrGrid(text);
  let path = "";
  g.forEach((row, r) => row.forEach((on, c) => { if (on) path += `M${c + quiet} ${r + quiet}h1v1h-1z`; }));
  return { path, size: g.length + quiet * 2 };
}
