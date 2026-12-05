import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  platform: "node",
  // Workspace packages ship TypeScript source, so they must be compiled into
  // the bundle. Everything else is installed from npm at runtime.
  deps: { alwaysBundle: [/^@tmmaculate\//] },
});
