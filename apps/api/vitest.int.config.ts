import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Integration tests need a real Postgres. Locally the URL comes from the
// repo-root .env; in CI it is set by the workflow.
const envFile = new URL("../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["src/**/*.int.test.ts"],
    // Every file uses the same database, so files must not run side by side.
    fileParallelism: false,
  },
});
