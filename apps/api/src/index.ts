import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createDb } from "./db/client.ts";
import { loadEnv } from "./env.ts";
import { startIngestion } from "./ingest/index.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { createProvider } from "./providers/index.ts";

const env = loadEnv();
const database = createDb(env.DATABASE_URL);

await database.migrate(MIGRATIONS_DIR);

const app = createApp({ pingDb: database.ping, staticDir: env.STATIC_DIR });

const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  console.log(`tmmaculate API listening on http://localhost:${port}`);
});

const ingestion =
  env.STATS_PROVIDER === "none"
    ? null
    : startIngestion({
        db: database.db,
        provider: createProvider(env.STATS_PROVIDER),
        livePollMs: env.LIVE_POLL_SECONDS * 1000,
      });
console.log(
  ingestion
    ? `NBA data: syncing from ${env.STATS_PROVIDER}`
    : "NBA data: off (set STATS_PROVIDER to turn it on)",
);

async function shutdown() {
  server.close();
  await ingestion?.stop();
  await database.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
