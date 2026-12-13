import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Six-digit codes that change every 30 seconds (RFC 6238, SHA-1), which every authenticator app
 * makes. Node's crypto is all it takes, so no library.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP = 30;

export function base32(bytes: Buffer): string {
  let out = "", acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(acc >>> bits) & 31]; }
    acc &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(acc << (5 - bits)) & 31] : out;
}

export function fromBase32(text: string): Buffer {
  const out: number[] = [];
  let acc = 0, bits = 0;
  for (const ch of text.toUpperCase().replace(/[\s=]/g, "")) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error("not base32");
    acc = (acc << 5) | v;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((acc >>> bits) & 255); acc &= (1 << bits) - 1; }
  }
  return Buffer.from(out);
}

/** 160 random bits, the size RFC 4226 recommends */
export const newSecret = () => base32(randomBytes(20));

export function codeAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(msg).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const stepNow = (now = Date.now()) => Math.floor(now / 1000 / STEP);

/** the time step a code belongs to: now, or one either side for a phone whose clock is a little off */
export function matchingStep(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const at = stepNow(now);
  for (const step of [at, at - 1, at + 1]) {
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** what the app scans. The name under the code in the app is the email. */
export const otpauthUrl = (secret: string, email: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email.slice(0, 80))}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
