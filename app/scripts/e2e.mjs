// Build-independent e2e runner: starts `next start` on a throwaway PGlite database, runs
// test/e2e/slice.mjs against it, stops the server. Run `npm run build` first.
//   npm run e2e            (Edge)      BROWSER=chrome npm run e2e
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = 3200 + Math.floor(Math.random() * 500);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-e2e-"));
const log = [];
const server = spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port)], {
  env: { ...process.env, PGLITE_DIR: path.join(dir, "db"), OUTBOX_DIR: path.join(dir, "outbox"), EMAIL_TRANSPORT: "outbox", APP_URL: `http://localhost:${port}`, POSTMARK_SERVER_TOKEN: "", DATABASE_URL: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", (d) => log.push(String(d)));
server.stderr.on("data", (d) => log.push(String(d)));

const stop = () => { try { server.kill(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); };
const base = `http://localhost:${port}`;
for (let i = 0; i < 60; i++) {
  try { await fetch(base + "/setup"); break; } catch { await new Promise((r) => setTimeout(r, 500)); }
}
const run = spawn(process.execPath, ["test/e2e/slice.mjs", base, process.env.BROWSER === "chrome" ? "chrome" : "msedge"], { stdio: "inherit", env: { ...process.env, OUTBOX_DIR: path.join(dir, "outbox") } });
run.on("exit", (code) => {
  const serverErrors = log.join("").split("\n").filter((l) => l.includes("⨯"));
  if (serverErrors.length) console.error("server errors:\n" + serverErrors.join("\n"));
  stop();
  process.exit(code || (serverErrors.length ? 1 : 0));
});
