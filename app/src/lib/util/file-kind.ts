/**
 * What a file really is, from its first bytes (plus the extension for text and Office files).
 * Shared: the browser checks before uploading, the server checks again and its answer counts.
 */
const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const KINDS: { mime: string; test: (b: Uint8Array) => boolean }[] = [
  { mime: "application/pdf", test: (b) => startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d]) },
  { mime: "image/png", test: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mime: "image/jpeg", test: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  { mime: "image/gif", test: (b) => startsWith(b, [0x47, 0x49, 0x46, 0x38]) },
  { mime: "image/webp", test: (b) => startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8) },
  // HEIC/HEIF: an ISO box "ftyp" with a heic-family brand (iPhone photos)
  { mime: "image/heic", test: (b) => startsWith(b, [0x66, 0x74, 0x79, 0x70], 4) && /^(heic|heix|hevc|mif1|msf1)$/.test(ascii(b, 8, 12)) },
];
const TEXT: Record<string, string> = { csv: "text/csv", txt: "text/plain" };
const OFFICE: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export const ACCEPT = ".pdf,.png,.jpg,.jpeg,.gif,.webp,.heic,.heif,.csv,.txt,.xlsx,.docx";
export const MAX_BYTES = 25 * 1024 * 1024;
export const UNSUPPORTED = "That file type isn't supported. Use a PDF, a photo (JPEG, PNG, HEIC), or a spreadsheet.";

/** checks the first 8 KB; returns the MIME type, or null when it isn't a kind we keep */
export function sniff(name: string, b: Uint8Array): string | null {
  const k = KINDS.find((x) => x.test(b));
  if (k) return k.mime;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (OFFICE[ext] && startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return OFFICE[ext];
  if (TEXT[ext] && !b.subarray(0, 8192).includes(0)) return TEXT[ext];
  return null;
}
