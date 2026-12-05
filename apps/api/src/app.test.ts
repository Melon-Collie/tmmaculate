import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

const up = createApp({ pingDb: async () => {} });
const down = createApp({
  pingDb: async () => {
    throw new Error("connection refused");
  },
});

describe("GET /api/v1/health", () => {
  it("reports ok when the database answers", async () => {
    const res = await up.request("/api/v1/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", database: "up" });
  });

  it("reports degraded with a 503 when the database does not answer", async () => {
    const res = await down.request("/api/v1/health");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", database: "down" });
  });
});

describe("POST /api/v1/scoring/preview", () => {
  const post = (body: unknown) =>
    up.request("/api/v1/scoring/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("scores with the default rules when none are given", async () => {
    const res = await post({ stats: { points: 20, rebounds: 5 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ points: 26 });
  });

  it("scores with custom rules", async () => {
    const res = await post({ stats: { points: 20, rebounds: 5 }, rules: { rebounds: 2 } });
    expect(await res.json()).toEqual({ points: 10, rules: { rebounds: 2 } });
  });

  it("rejects an invalid stat line", async () => {
    const res = await post({ stats: { points: -3 } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: {
        code: "invalid_request",
        message: "The request failed validation.",
        issues: [{ path: "stats.points", message: expect.any(String) }],
      },
    });
  });
});

describe("routing", () => {
  it("serves an OpenAPI document that lists every route", async () => {
    const res = await up.request("/api/openapi.json");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { paths: Record<string, unknown> };
    expect(Object.keys(doc.paths).sort()).toEqual(["/api/v1/health", "/api/v1/scoring/preview"]);
  });

  it("answers unknown API paths with a JSON 404", async () => {
    const res = await up.request("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});

describe("serving the web app", () => {
  let dir: string;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "tmmaculate-static-"));
    await writeFile(join(dir, "index.html"), "<title>shell</title>");
    await writeFile(join(dir, "app.js"), "console.log(1)");
    app = createApp({ pingDb: async () => {}, staticDir: dir });
  });

  afterAll(() => rm(dir, { recursive: true }));

  it("serves files that exist", async () => {
    const res = await app.request("/app.js");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("console.log(1)");
  });

  it("serves the app shell for client-side routes", async () => {
    const res = await app.request("/leagues/123");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("shell");
  });

  it("answers a missing file with a 404 instead of the app shell", async () => {
    expect((await app.request("/assets/gone.js")).status).toBe(404);
  });

  it("still answers unknown API paths with JSON", async () => {
    const res = await app.request("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});
