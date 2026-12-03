import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Field encryption for the few values that must not sit in the database as plain text (a vendor's
 * SSN or EIN for 1099s). AES-256-GCM; the key is DATA_ENCRYPTION_KEY (32 bytes, base64), yours.
 * Stored as "v1:<base64 iv|tag|ciphertext>" so the key can be rotated with a v2 later.
 *
 * Without a key: development and test use a fixed local key; a production build refuses to
 * encrypt, so the field can't be saved until you set one (`openssl rand -base64 32`).
 */
function key(): Buffer | null {
  const k = process.env.DATA_ENCRYPTION_KEY;
  if (k) {
    const b = Buffer.from(k, "base64");
    if (b.length !== 32) throw new Error("DATA_ENCRYPTION_KEY must be 32 bytes, base64");
    return b;
  }
  if (process.env.NODE_ENV === "production") return null;
  return createHash("sha256").update("ledger-dev-only-key").digest();
}

export const canEncrypt = () => key() != null;

export function encryptField(plain: string): string {
  const k = key();
  if (!k) throw new Error("DATA_ENCRYPTION_KEY is not set");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
}

/** null if it can't be read (wrong key, tampered, or not encrypted) */
export function decryptField(stored: string | null): string | null {
  if (!stored?.startsWith("v1:")) return null;
  const k = key();
  if (!k) return null;
  try {
    const raw = Buffer.from(stored.slice(3), "base64");
    const d = createDecipheriv("aes-256-gcm", k, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** "12-3456789" → "•••••6789" */
export const maskTail = (v: string | null) => (v ? `•••••${v.replace(/\D/g, "").slice(-4)}` : null);
