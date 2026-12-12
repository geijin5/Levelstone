// Server for the Playwright suite (playwright.config.ts starts it): a fresh PGlite database with two
// seeded users, each with their own books, email captured in e2e/.outbox, and a test webhook secret.
// Needs a production build first (`npm run test:e2e` does both).
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const port = process.argv[2] ?? "3500";
const root = path.resolve(".data", "e2e");
const outbox = path.resolve("e2e", ".outbox");
fs.rmSync(root, { recursive: true, force: true });
fs.rmSync(outbox, { recursive: true, force: true });
const env = { ...process.env, PGLITE_DIR: path.join(root, "db"), DATABASE_URL: "", POSTMARK_SERVER_TOKEN: "", FILES_DIR: path.join(root, "files"), SUPABASE_URL: "", DATA_ENCRYPTION_KEY: "ZTJlLW9ubHktZmllbGQta2V5LW5vdC1hLXNlY3JldCE=", BETA_MAX_COMPANIES: "none", SEED_IDLE_MINUTES: "480" };
const seed = (extra) => execFileSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), "--conditions=react-server", "scripts/seed.ts"], { env: { ...env, ...extra }, stdio: "inherit" });
seed({ SEED_EMAIL: "demo@example.test", SEED_PASSWORD: "e2e-demo-password", SEED_MEMBERS: "viewer@example.test:e2e-viewer-password:reports_only,staff@example.test:e2e-staff-password:standard" });
seed({ SEED_EMAIL: "second@example.test", SEED_PASSWORD: "e2e-second-password", SEED_COMPANY: "Second Shop" });

const server = spawn(process.execPath, [path.join("node_modules", "next", "dist", "bin", "next"), "start", "-p", port], {
  env: {
    ...env,
    APP_URL: `http://localhost:${port}`,
    // turns receipt reading on; the specs answer its requests themselves, so nothing is sent
    ANTHROPIC_API_KEY: "e2e-not-a-key",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
    EMAIL_TRANSPORT: "outbox",
    OUTBOX_DIR: outbox,
    STRIPE_WEBHOOK_SECRET: "whsec_e2e_test_only",
    CRON_SECRET: "e2e-cron-secret",
    INBOUND_EMAIL_SECRET: "e2e-inbound-secret",
    INBOUND_EMAIL_DOMAIN: "in.example.test",
    // the self-hosting checklist (Settings, Server setup), for the demo owner only
    SELF_HOSTED: "1",
    SERVER_ADMIN_EMAILS: "demo@example.test",
  },
  stdio: "inherit",
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { server.kill(); process.exit(0); });
server.on("exit", (code) => process.exit(code ?? 0));
