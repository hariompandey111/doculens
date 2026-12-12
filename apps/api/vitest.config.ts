import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    // The suites share one database, and the worker claims jobs across users.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      DATABASE_URL: "postgres://doclens_app:app-local-only@localhost:5433/doclens_test",
      APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      STORAGE_DIR: join(tmpdir(), "doclens-test-storage"),
      MODEL_CACHE_DIR: join(import.meta.dirname, ".model-cache"),
      AUTH_RATE_LIMIT: "1000",
      CHAT_RATE_LIMIT: "1000",
      UPLOAD_RATE_LIMIT: "1000",
    },
  },
});
