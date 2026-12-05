/**
 * For e2e/beta-full.spec.ts: before its own server starts, add one confirmed user with no books to
 * the database at PGLITE_DIR, so the spec can see setup while the beta is full.
 * Run with tsx: PGLITE_DIR=... BF_EMAIL=... BF_PASSWORD=... tsx e2e/support/beta-full-db.ts
 */
import { openDb } from "../../src/lib/db/core";
import { hashPassword } from "../../src/lib/auth/password";

async function main() {
  const db = await openDb(process.env.PGLITE_DIR);
  await db.query(`insert into app_auth.users (email, email_verified_at, password_hash) values ($1, now(), $2)`, [
    process.env.BF_EMAIL,
    await hashPassword(process.env.BF_PASSWORD!),
  ]);
  await (db as unknown as { close?: () => Promise<void> }).close?.();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
