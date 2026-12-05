import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { loadEnv } from "../env.ts";
import { MIGRATIONS_DIR } from "../paths.ts";
import { signedOutDeps } from "../testing.ts";
import { createDb } from "./client.ts";

const database = createDb(loadEnv().DATABASE_URL);

afterAll(() => database.close());

describe("database", () => {
  it("applies migrations, and applying them again is a no-op", async () => {
    await database.migrate(MIGRATIONS_DIR);
    await database.migrate(MIGRATIONS_DIR);
  });

  it("answers a ping", async () => {
    await expect(database.ping()).resolves.toBeUndefined();
  });

  it("makes the health endpoint report ok", async () => {
    const app = createApp({ ...signedOutDeps(), pingDb: database.ping });
    const res = await app.request("/api/v1/health");
    expect(await res.json()).toEqual({ status: "ok", database: "up" });
  });
});
