/**
 * Reads a raw email (RFC 5322 / MIME) into what the bills inbox needs: who sent it, the subject,
 * the words, and the attached files. Used for mail handed over as it arrived, by the
 * scripts in deploy/google and deploy/cloudflare. Anything it can't make sense of is left out, never thrown:
 * the message still lands in the inbox.
 */
export type MimeFile = { name: string; contentType: string; bytes: Buffer; inline: boolean };
export type ParsedMail = { from: { name: string | null; email: string }; subject: string | null; messageId: string | null; text: string | null; files: MimeFile[] };

const MAX_DEPTH = 20;
const MAX_PARTS = 500;
const MAX_HEADERS = 256 * 1024;
/** the longest header worth reading; anyone can send mail here, so nothing may take long to read */
const MAX_VALUE = 8000;
type Headers = Map<string, string>;

function decodeCharset(bytes: Buffer, charset: string | undefined): string {
  try {
    return new TextDecoder(charset?.replace(/\*.*$/, "") || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function quotedPrintable(s: string): Buffer {
  return Buffer.from(s.replace(/(?<![ \t])[ \t]+(?=\r?\n|$)/g, "").replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1");
}

/** "=?UTF-8?B?...?=" in a subject, name or file name → the words it stands for */
export function decodeWords(s: string): string {
  // the bytes of neighbouring words in one charset are joined first: a letter can be split across them
  const joined = s.slice(0, MAX_VALUE).replace(/\?=\s+=\?/g, "?==?");
  return joined.replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=)+/gi, (run) => {
    const out: { charset: string; bytes: Buffer[] }[] = [];
    for (const m of run.matchAll(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi)) {
      const bytes = m[2].toLowerCase() === "b" ? Buffer.from(m[3], "base64") : quotedPrintable(m[3].replace(/_/g, "=20"));
      const last = out.at(-1);
      if (last && last.charset.toLowerCase() === m[1].toLowerCase()) last.bytes.push(bytes);
      else out.push({ charset: m[1], bytes: [bytes] });
    }
    return out.map((w) => decodeCharset(Buffer.concat(w.bytes), w.charset)).join("");
  });
}

/** where the headers stop and the body starts */
function split(raw: Buffer): { headers: Headers; body: Buffer } {
  const headers: Headers = new Map();
  let pos = 0, text = "";
  while (pos < raw.length) {
    const nl = raw.indexOf(10, pos);
    const end = nl < 0 ? raw.length : nl;
    const next = nl < 0 ? raw.length : nl + 1;
    const blank = end === pos || (end === pos + 1 && raw[pos] === 13);
    if (blank || next > MAX_HEADERS) { if (blank) pos = next; break; }
    pos = next;
  }
  // headers are ASCII, or UTF-8 in newer mail
  text = raw.subarray(0, pos).toString("utf8").replace(/\r?\n[ \t]+/g, " ");
  for (const line of text.split(/\r?\n/)) {
    const c = line.indexOf(":");
    if (c <= 0) continue;
    const key = line.slice(0, c).trim().toLowerCase();
    if (!headers.has(key)) headers.set(key, line.slice(c + 1).trim());
  }
  return { headers, body: raw.subarray(pos) };
}

/** `attachment; filename="a.pdf"` → its value and parameters, including the split and encoded forms (RFC 2231) */
export function parseParams(header: string | undefined): { value: string; params: Record<string, string> } {
  const params: Record<string, string> = {};
  if (!header) return { value: "", params };
  const v = header.slice(0, MAX_VALUE);
  const pieces = new Map<string, { n: number; text: string; encoded: boolean }[]>();
  const value = v.split(";", 1)[0].trim().toLowerCase();
  for (const m of v.slice(v.split(";", 1)[0].length).matchAll(/;\s*([^\s=;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) {
    const key = m[1].toLowerCase();
    const text = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : m[3].trim();
    const ext = key.match(/^([^*]+)\*(?:(\d+)(\*)?)?$/);
    if (!ext) { params[key] ??= text; continue; }
    const list = pieces.get(ext[1]) ?? [];
    list.push({ n: Number(ext[2] ?? 0), text, encoded: ext[2] === undefined || !!ext[3] });
    pieces.set(ext[1], list);
  }
  for (const [key, list] of pieces) {
    list.sort((a, b) => a.n - b.n);
    let charset = "utf-8";
    const lead = list[0].encoded ? list[0].text.match(/^([^']*)'[^']*'([\s\S]*)$/) : null;
    if (lead) { charset = lead[1] || charset; list[0].text = lead[2]; }
    const bytes = list.map((p) => (p.encoded ? Buffer.from(p.text.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1") : Buffer.from(p.text, "utf8")));
    params[key] = decodeCharset(Buffer.concat(bytes), charset);
  }
  return { value, params };
}

/** `"Ace, Inc." <billing@ace.com>, other@x.com` → the first one */
export function parseAddress(v: string | undefined): { name: string | null; email: string } {
  const s = (v ?? "").slice(0, 2000);
  const angle = s.match(/<([^<>]*)>/);
  if (!angle) return { name: null, email: (s.match(/[^\s,;<>"]+@[^\s,;<>"]+/)?.[0] ?? "").toLowerCase() };
  const name = decodeWords(s.slice(0, angle.index).trim().replace(/^"([\s\S]*)"$/, "$1").replace(/\\(.)/g, "$1")).trim();
  return { name: name || null, email: angle[1].trim().toLowerCase() };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", euro: "€", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", copy: "©" };

/** a receipt with only an HTML version, as plain words: enough to read it and to find the total */
export function htmlToText(html: string): string {
  return html.slice(0, 2_000_000)
    .replace(/\s+/g, " ")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(style|script|head|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/<br\b[^<>]*>|<\/(?:p|div|tr|li|h[1-6]|table)\s*>/gi, "\n")
    .replace(/<\/t[dh]\s*>/gi, " ")
    .replace(/<[^<>]*>/g, "")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** the parts between the boundary lines of a multipart body */
function multipart(body: Buffer, boundary: string): Buffer[] {
  const mark = Buffer.from(`--${boundary}`, "utf8");
  const out: Buffer[] = [];
  let from = -1, at = 0;
  while (out.length < MAX_PARTS) {
    const i = body.indexOf(mark, at);
    if (i < 0) break;
    at = i + mark.length;
    if (i > 0 && body[i - 1] !== 10) continue; // only at the start of a line
    let j = at;
    const closing = body[j] === 45 && body[j + 1] === 45;
    if (closing) j += 2;
    while (body[j] === 32 || body[j] === 9 || body[j] === 13) j++;
    if (j < body.length && body[j] !== 10) continue; // a longer boundary that starts the same way
    if (from >= 0) {
      let end = i - 1; // the line break before a boundary belongs to the boundary
      if (end > from && body[end - 1] === 13) end--;
      out.push(body.subarray(from, Math.max(from, end)));
    }
    from = closing ? -1 : j + 1;
    if (closing) break;
    at = j;
  }
  if (from >= 0 && from < body.length && out.length < MAX_PARTS) out.push(body.subarray(from)); // cut off before its last boundary
  return out;
}

function decodeBody(body: Buffer, encoding: string | undefined): Buffer {
  switch (encoding?.trim().toLowerCase()) {
    case "base64": return Buffer.from(body.toString("latin1"), "base64");
    case "quoted-printable": return quotedPrintable(body.toString("latin1"));
    default: return body;
  }
}

export function parseMail(raw: Buffer): ParsedMail {
  const top = split(raw);
  const texts: string[] = [], htmls: string[] = [], files: MimeFile[] = [];
  let seen = 0;

  const walk = (headers: Headers, body: Buffer, depth: number) => {
    if (depth > MAX_DEPTH || ++seen > MAX_PARTS) return;
    const type = parseParams(headers.get("content-type"));
    const disp = parseParams(headers.get("content-disposition"));
    const mime = type.value || "text/plain";
    if (mime.startsWith("multipart/") && type.params.boundary) {
      for (const part of multipart(body, type.params.boundary)) {
        const p = split(part);
        walk(p.headers, p.body, depth + 1);
      }
      return;
    }
    const bytes = decodeBody(body, headers.get("content-transfer-encoding"));
    // an email forwarded as an attachment: what matters is the receipt inside it
    if (mime === "message/rfc822") {
      const inner = split(bytes);
      if (inner.headers.get("subject")) texts.push(decodeWords(inner.headers.get("subject")!));
      walk(inner.headers, inner.body, depth + 1);
      return;
    }
    const name = decodeWords(disp.params.filename ?? type.params.name ?? "").trim();
    if (disp.value !== "attachment" && !name && (mime === "text/plain" || mime === "text/html")) {
      (mime === "text/html" ? htmls : texts).push(decodeCharset(bytes, type.params.charset));
      return;
    }
    if (!bytes.length || mime.startsWith("text/calendar")) return;
    const ext = mime.match(/^(?:image|application)\/(pdf|png|jpeg|gif|webp|heic)$/)?.[1];
    files.push({ name: name || `file${ext ? `.${ext === "jpeg" ? "jpg" : ext}` : ""}`, contentType: mime, bytes, inline: disp.value !== "attachment" && headers.has("content-id") });
  };
  walk(top.headers, top.body, 0);

  const plain = texts.join("\n").trim();
  const html = htmls.length ? htmlToText(htmls.join("\n")) : "";
  return {
    from: parseAddress(top.headers.get("from")),
    subject: top.headers.has("subject") ? decodeWords(top.headers.get("subject")!) : null,
    messageId: top.headers.get("message-id")?.trim() || null,
    // some shops send a plain version that only says "view this in a browser"
    text: (plain.length < 200 && html.length > plain.length ? [plain, html].filter(Boolean).join("\n\n") : plain) || null,
    // real attachments first, so a signature's logos can't use up the room
    files: [...files.filter((f) => !f.inline), ...files.filter((f) => f.inline)],
  };
}
