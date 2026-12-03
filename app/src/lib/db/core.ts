import { PGlite, types, type Transaction } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import fs from "node:fs";
import path from "node:path";

/**
 * Database core (no server-only guard, so scripts and tests can use it). The app imports client.ts.
 *
 * Dev database: PGlite (Postgres 16 in WASM), persisted to .data/pglite, running the real
 * migrations in db/migrations. replica-backend swaps this module for Supabase Postgres; the
 * `Db` interface below (query + transaction) is all the services use, so screens don't change.
 */
export type Queryable = Pick<PGlite, "query"> | Transaction;
export type Db = {
  query: PGlite["query"];
  transaction: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
};

/** the single dev user until real auth (replica-backend) */
export const DEV_USER_ID = "00000000-0000-4000-8000-000000000001";

const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

async function migrate(db: PGlite) {
  await db.exec(`create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await db.query<{ name: string }>(`select name from _migrations`)).rows.map((r) => r.name));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query(`insert into _migrations (name) values ($1)`, [f]);
    });
  }
}

export async function openDb(dataDir?: string): Promise<PGlite> {
  const db = new PGlite({
    dataDir,
    extensions: { pg_trgm },
    // accounting dates stay "YYYY-MM-DD" strings, never JS Dates (a Date shifts with the time zone)
    parsers: { [types.DATE]: (v: string) => v },
  });
  await db.waitReady;
  await migrate(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'owner@example.test') on conflict do nothing`, [DEV_USER_ID]);
  await db.exec(`set request.jwt.claim.sub = '${DEV_USER_ID}'`);
  return db;
}

