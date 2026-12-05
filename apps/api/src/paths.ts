import { fileURLToPath } from "node:url";

// Resolved relative to this file. That is correct both when running from
// src/ and from the bundled dist/index.mjs, because each sits one level below
// the package root. Keep this file directly in src/.
export const MIGRATIONS_DIR = fileURLToPath(new URL("../drizzle", import.meta.url));
