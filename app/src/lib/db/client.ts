import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { openDb } from "./core";

export * from "./core";

const g = globalThis as unknown as { __ledgerDb?: Promise<PGlite> };

/** one instance per server process (survives dev hot reloads) */
export function getDb(): Promise<PGlite> {
  if (!g.__ledgerDb) {
    const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
    fs.mkdirSync(dir, { recursive: true });
    g.__ledgerDb = openDb(dir);
  }
  return g.__ledgerDb;
}
