import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.ts";

const BASE = { DATABASE_URL: "postgres://user:password@localhost:5432/db" };

describe("loadEnv", () => {
  it("contacts no NBA data provider unless one is chosen", () => {
    expect(loadEnv(BASE).STATS_PROVIDER).toBe("none");
  });

  it("wants a key of the operator's own for balldontlie", () => {
    expect(() => loadEnv({ ...BASE, STATS_PROVIDER: "balldontlie" })).toThrow(
      "BALLDONTLIE_API_KEY",
    );
    // As compose passes a setting the operator left out.
    expect(() =>
      loadEnv({ ...BASE, STATS_PROVIDER: "balldontlie", BALLDONTLIE_API_KEY: "" }),
    ).toThrow("BALLDONTLIE_API_KEY");

    const env = loadEnv({ ...BASE, STATS_PROVIDER: "balldontlie", BALLDONTLIE_API_KEY: "a-key" });
    expect(env.BALLDONTLIE_API_KEY).toBe("a-key");
    expect(env.BALLDONTLIE_REQUESTS_PER_MINUTE).toBe(60);
  });

  it("does not mind a balldontlie key that is not in use", () => {
    expect(loadEnv({ ...BASE, BALLDONTLIE_API_KEY: "a-key" }).STATS_PROVIDER).toBe("none");
  });
});
