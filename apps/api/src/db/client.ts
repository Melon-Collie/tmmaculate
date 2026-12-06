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
    /**
     * Hears every NOTIFY on a channel, on a connection of its own that is
     * opened again if it drops. `onListening` is called each time it is
     * listening: the first time, and after every gap in which notifications
     * may have been lost. This needs a real connection to Postgres; a pooler
     * that hands connections out per transaction cannot do it.
     */
    listen: async (
      channel: string,
      onNotify: (payload: string) => void,
      onListening?: () => void,
    ): Promise<void> => {
      await sql.listen(channel, onNotify, onListening);
    },
    close: () => sql.end({ timeout: 5 }),
  };
}

export type Db = ReturnType<typeof createDb>["db"];

/** A transaction handle, as passed to the callback of `db.transaction`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
