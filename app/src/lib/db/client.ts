import "server-only";
import fs from "node:fs";
import path from "node:path";
import { openDb, type BaseDb } from "./core";

export * from "./core";

const g = globalThis as unknown as { __ledgerDb?: Promise<BaseDb> };

/**
 * The owner connection, one per server process (survives dev hot reloads). Bypasses RLS:
 * screens and actions must wrap it with userDb() (see src/lib/context.ts), never query it directly.
 */
export function getBaseDb(): Promise<BaseDb> {
  if (!g.__ledgerDb) {
    if (process.env.DATABASE_URL) {
      g.__ledgerDb = openDb();
    } else {
      const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
      fs.mkdirSync(dir, { recursive: true });
      g.__ledgerDb = openDb(dir);
    }
    g.__ledgerDb.catch(() => { g.__ledgerDb = undefined; });
  }
  return g.__ledgerDb;
}
