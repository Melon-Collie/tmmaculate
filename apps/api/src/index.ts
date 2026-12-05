import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createDb } from "./db/client.ts";
import { loadEnv } from "./env.ts";
import { MIGRATIONS_DIR } from "./paths.ts";

const env = loadEnv();
const database = createDb(env.DATABASE_URL);

await database.migrate(MIGRATIONS_DIR);

const app = createApp({ pingDb: database.ping, staticDir: env.STATIC_DIR });

const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  console.log(`tmmaculate API listening on http://localhost:${port}`);
});

async function shutdown() {
  server.close();
  await database.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
