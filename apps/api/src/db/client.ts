import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema.ts";

export function createDb(url: string) {
  // Postgres NOTICE messages (e.g. "relation already exists, skipping" from the
  // migrator) are not worth logging.
  const sql = postgres(url, { onnotice: () => {} });
  const db = drizzle(sql, { schema, casing: "snake_case" });
  return {
    db,
    /** Throws if the database cannot be reached. */
    ping: async () => {
      await sql`select 1`;
    },
    migrate: (migrationsFolder: string) => migrate(db, { migrationsFolder }),
    close: () => sql.end({ timeout: 5 }),
  };
}

export type Db = ReturnType<typeof createDb>["db"];

/** A transaction handle, as passed to the callback of `db.transaction`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
