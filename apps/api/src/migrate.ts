import { createDb } from "./db/client.ts";
import { loadEnv } from "./env.ts";
import { MIGRATIONS_DIR } from "./paths.ts";

const database = createDb(loadEnv().DATABASE_URL);
try {
  await database.migrate(MIGRATIONS_DIR);
  console.log("Migrations applied.");
} finally {
  await database.close();
}
