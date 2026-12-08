import { defineConfig } from "vitest/config";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // OUTBOX_DIR: email a test sends without its own transport stays out of the dev outbox
  test: { env: { BETA_MAX_COMPANIES: "none", OUTBOX_DIR: path.join(os.tmpdir(), "levelstone-vitest-outbox") }, environment: "node", include: ["test/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // `server-only` throws outside the React server build; tests run plain Node
      "server-only": path.resolve(__dirname, "test/server-only-stub.ts"),
    },
  },
});
