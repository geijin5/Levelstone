import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * Password hashing with scrypt (memory-hard, built into Node, no native addon).
 * Format: scrypt$N$r$p$salt$hash (base64url), so the cost can be raised later and old hashes still verify.
 * N=2^15, r=8, p=1 ≈ 32 MB and ~50-100 ms per hash: OWASP's scrypt minimum is N=2^17 with p=1 OR
 * N=2^15 with r=8 at ~32 MB; we use the latter to keep serverless memory predictable.
 */
const N = 2 ** 15, R = 8, P = 1, KEYLEN = 32;

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  const opts: ScryptOptions = { N: n, r, p, maxmem: 128 * n * r * 2 };
  return new Promise((ok, fail) => scryptCb(password.normalize("NFKC"), salt, KEYLEN, opts, (e, key) => (e ? fail(e) : ok(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, N, R, P);
  return ["scrypt", N, R, P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) {
    // same work as a real check, so "no such user" and "wrong password" take the same time
    await scrypt(password, randomBytes(16), N, R, P);
    return false;
  }
  const [alg, n, r, p, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const got = await scrypt(password, Buffer.from(salt, "base64url"), Number(n), Number(r), Number(p));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
