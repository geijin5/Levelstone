import { PGlite, types } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import fs from "node:fs";
import path from "node:path";

/**
 * Database core (no server-only guard, so scripts and tests can use it). The app imports client.ts.
 *
 * Two drivers behind one small interface:
 * - DATABASE_URL set → node-postgres (Supabase Postgres, Neon, any Postgres 15+).
 * - otherwise → PGlite (Postgres 16 in WASM) persisted to .data/pglite, for dev and tests.
 * Both run the same migrations in db/migrations.
 *
 * Access model: the base connection is the database owner and bypasses RLS. It is used only by
 * auth (src/lib/auth), webhooks, jobs, migrations and seeding. Everything a user does goes through
 * userDb(), which runs each statement as the `authenticated` role with app.user_id set, so the
 * RLS policies in 0001_init.sql decide what comes back.
 */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}
/** the owner connection: also runs multi-statement SQL (migrations) */
export interface BaseDb extends Db {
  exec(sql: string): Promise<unknown>;
  close(): Promise<void>;
}

const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

export async function migrate(db: BaseDb) {
  await db.exec(`create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await db.query<{ name: string }>(`select name from _migrations`)).rows.map((r) => r.name));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
    // one transaction per file: a failing migration leaves nothing half-applied
    await db.exec(`begin;\n${sql}\n;insert into _migrations (name) values ('${f.replace(/'/g, "''")}');\ncommit;`).catch(async (e) => {
      await db.exec("rollback").catch(() => {});
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    });
    applied.push(f);
  }
  return applied;
}

export async function openPglite(dataDir?: string): Promise<BaseDb> {
  const db = new PGlite({
    dataDir,
    extensions: { pg_trgm },
    // accounting dates stay "YYYY-MM-DD" strings, never JS Dates (a Date shifts with the time zone)
    parsers: { [types.DATE]: (v: string) => v },
  });
  await db.waitReady;
  return db as unknown as BaseDb;
}

export async function openPostgres(url: string): Promise<BaseDb> {
  const pg = (await import("pg")).default;
  const parsers = new Map<number, (v: string) => unknown>([
    [1082, (v) => v], // date → "YYYY-MM-DD"
    [20, (v) => Number(v)], // bigint → number (cents fit easily in 2^53)
  ]);
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    types: { getTypeParser: ((oid: number, format?: "text" | "binary") => parsers.get(oid) ?? pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser },
  });
  const wrap = (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Queryable => ({
    query: async <T,>(sql: string, params?: unknown[]) => ({ rows: (await c.query(sql, params)).rows as T[] }),
  });
  return {
    ...wrap(pool),
    exec: (sql) => pool.query(sql),
    close: () => pool.end(),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const out = await fn(wrap(client));
        await client.query("commit");
        return out;
      } catch (e) {
        await client.query("rollback").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

/** open the configured database and bring its schema up to date */
export async function openDb(dataDir?: string): Promise<BaseDb> {
  const db = process.env.DATABASE_URL && !dataDir ? await openPostgres(process.env.DATABASE_URL) : await openPglite(dataDir);
  await migrate(db);
  return db;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The only way user requests reach the books. Each statement (or each `transaction`) runs in its
 * own DB transaction as role `authenticated` with app.user_id = the signed-in user, both `local`
 * so nothing leaks to the next request on a pooled connection.
 */
export function userDb(base: Db, userId: string): Db {
  if (!UUID.test(userId)) throw new Error("userDb: bad user id");
  const enter = (tx: Queryable) =>
    tx.query(`select set_config('role', 'authenticated', true), set_config('app.user_id', $1, true)`, [userId]);
  return {
    query: <T,>(sql: string, params?: unknown[]) =>
      base.transaction(async (tx) => {
        await enter(tx);
        return tx.query<T>(sql, params);
      }),
    transaction: (fn) =>
      base.transaction(async (tx) => {
        await enter(tx);
        return fn(tx);
      }),
  };
}
