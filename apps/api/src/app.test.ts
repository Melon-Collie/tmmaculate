import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { signedOutDeps, TEST_ORIGIN } from "./testing.ts";

const up = createApp({ ...signedOutDeps(), pingDb: async () => {} });
const down = createApp({
  ...signedOutDeps(),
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
    const rules = { weights: { rebounds: 2 }, bonuses: [] };
    const res = await post({ stats: { points: 20, rebounds: 5 }, rules });
    expect(await res.json()).toEqual({ points: 10, bonuses: [], rules });
  });

  it("adds the bonuses a stat line earns and names them", async () => {
    const big = ["points", "rebounds", "assists"].map((stat) => ({ stat, atLeast: 10 }));
    const rules = {
      weights: { points: 1 },
      bonuses: [
        { name: "Double-double", points: 2, required: 2, conditions: big },
        { name: "Triple-double", points: 3, required: 3, conditions: big },
      ],
    };
    const res = await post({ stats: { points: 20, rebounds: 12, assists: 9 }, rules });
    expect(await res.json()).toEqual({ points: 22, bonuses: ["Double-double"], rules });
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

describe("GET /api/v1/instance", () => {
  it("says whether the installation can send email, to anyone", async () => {
    expect(await (await up.request("/api/v1/instance")).json()).toEqual({
      emailEnabled: false,
      signUp: "open",
    });
    const withEmail = createApp({ ...signedOutDeps(), pingDb: async () => {}, emailEnabled: true });
    expect(await (await withEmail.request("/api/v1/instance")).json()).toEqual({
      emailEnabled: true,
      signUp: "open",
    });
  });

  it("says when new accounts are by invitation", async () => {
    const byInvite = createApp({
      ...signedOutDeps(),
      pingDb: async () => {},
      signUpNeedsInvite: async () => true,
    });
    expect(await (await byInvite.request("/api/v1/instance")).json()).toEqual({
      emailEnabled: false,
      signUp: "invite",
    });
  });
});

describe("routing", () => {
  it("serves an OpenAPI document that lists every route", async () => {
    const res = await up.request("/api/openapi.json");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { paths: Record<string, unknown> };
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/api/v1/handovers/{handoverCode}",
      "/api/v1/handovers/{handoverCode}/accept",
      "/api/v1/health",
      "/api/v1/instance",
      "/api/v1/invites/{inviteCode}",
      "/api/v1/invites/{inviteCode}/join",
      "/api/v1/leagues",
      "/api/v1/leagues/{leagueId}",
      "/api/v1/leagues/{leagueId}/commissioner",
      "/api/v1/leagues/{leagueId}/draft",
      "/api/v1/leagues/{leagueId}/draft/order",
      "/api/v1/leagues/{leagueId}/draft/pause",
      "/api/v1/leagues/{leagueId}/draft/picks",
      "/api/v1/leagues/{leagueId}/draft/picks/last",
      "/api/v1/leagues/{leagueId}/draft/resume",
      "/api/v1/leagues/{leagueId}/draft/start",
      "/api/v1/leagues/{leagueId}/events",
      "/api/v1/leagues/{leagueId}/feed",
      "/api/v1/leagues/{leagueId}/feed/comments/{commentId}",
      "/api/v1/leagues/{leagueId}/feed/comments/{commentId}/reactions/{emoji}",
      "/api/v1/leagues/{leagueId}/feed/items/{itemId}",
      "/api/v1/leagues/{leagueId}/feed/items/{itemId}/comments",
      "/api/v1/leagues/{leagueId}/feed/items/{itemId}/reactions/{emoji}",
      "/api/v1/leagues/{leagueId}/feed/posts",
      "/api/v1/leagues/{leagueId}/forecast",
      "/api/v1/leagues/{leagueId}/forecast/record",
      "/api/v1/leagues/{leagueId}/history",
      "/api/v1/leagues/{leagueId}/invite-code",
      "/api/v1/leagues/{leagueId}/matchups/{matchupId}",
      "/api/v1/leagues/{leagueId}/moves",
      "/api/v1/leagues/{leagueId}/next-season",
      "/api/v1/leagues/{leagueId}/picks",
      "/api/v1/leagues/{leagueId}/players",
      "/api/v1/leagues/{leagueId}/players/{playerId}",
      "/api/v1/leagues/{leagueId}/players/{playerId}/positions",
      "/api/v1/leagues/{leagueId}/schedule",
      "/api/v1/leagues/{leagueId}/scores",
      "/api/v1/leagues/{leagueId}/standings",
      "/api/v1/leagues/{leagueId}/teams/{teamId}",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/draft/autopick",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/draft/queue",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/handover",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/keepers",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/lineup",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/lineup/locks",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/players",
      "/api/v1/leagues/{leagueId}/teams/{teamId}/players/{playerId}",
      "/api/v1/leagues/{leagueId}/trades",
      "/api/v1/leagues/{leagueId}/trades/{tradeId}",
      "/api/v1/leagues/{leagueId}/trades/{tradeId}/accept",
      "/api/v1/leagues/{leagueId}/trades/{tradeId}/approve",
      "/api/v1/leagues/{leagueId}/trades/{tradeId}/decline",
      "/api/v1/leagues/{leagueId}/trades/{tradeId}/reject",
      "/api/v1/leagues/{leagueId}/trades/{tradeId}/veto",
      "/api/v1/leagues/{leagueId}/waivers",
      "/api/v1/leagues/{leagueId}/waivers/claims",
      "/api/v1/leagues/{leagueId}/waivers/claims/order",
      "/api/v1/leagues/{leagueId}/waivers/claims/{claimId}",
      "/api/v1/leagues/{leagueId}/waivers/order",
      "/api/v1/leagues/{leagueId}/waivers/teams/{teamId}/budget",
      "/api/v1/me",
      "/api/v1/me/emails",
      "/api/v1/me/tokens",
      "/api/v1/me/tokens/{tokenId}",
      "/api/v1/scoring/preview",
    ]);
  });

  it("hands everything under /api/auth to the auth handler", async () => {
    const app = createApp({
      ...signedOutDeps(),
      pingDb: async () => {},
      authHandler: (request) => Response.json({ handled: new URL(request.url).pathname }),
    });
    const res = await app.request("/api/auth/sign-in/email", { method: "POST" });
    expect(await res.json()).toEqual({ handled: "/api/auth/sign-in/email" });
  });

  it("answers unknown API paths with a JSON 404", async () => {
    const res = await up.request("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});

describe("signed out", () => {
  const json = { "content-type": "application/json" };
  const requests: [method: string, path: string, body?: unknown][] = [
    ["GET", "/api/v1/me"],
    ["GET", "/api/v1/me/tokens"],
    ["POST", "/api/v1/me/tokens", { name: "Bot", access: "read" }],
    ["DELETE", "/api/v1/me/tokens/1"],
    ["GET", "/api/v1/leagues"],
    ["POST", "/api/v1/leagues", { name: "League", teamName: "Team" }],
    ["GET", "/api/v1/leagues/1"],
    ["PATCH", "/api/v1/leagues/1", { name: "League" }],
    ["DELETE", "/api/v1/leagues/1"],
    ["POST", "/api/v1/leagues/1/invite-code"],
    ["POST", "/api/v1/leagues/1/next-season"],
    ["PUT", "/api/v1/leagues/1/teams/1/keepers", { playerIds: [1] }],
    ["PATCH", "/api/v1/leagues/1/teams/1", { name: "Team" }],
    ["DELETE", "/api/v1/leagues/1/teams/1"],
    ["POST", "/api/v1/invites/abc/join", { teamName: "Team" }],
    ["GET", "/api/v1/leagues/1/players"],
    ["GET", "/api/v1/leagues/1/teams/1"],
    ["POST", "/api/v1/leagues/1/teams/1/players", { playerId: 1 }],
    ["DELETE", "/api/v1/leagues/1/teams/1/players/1"],
    ["GET", "/api/v1/leagues/1/moves"],
    ["GET", "/api/v1/leagues/1/teams/1/lineup"],
    ["POST", "/api/v1/leagues/1/teams/1/lineup/locks", { playerId: 1, gameId: 1, slot: "G" }],
    ["GET", "/api/v1/leagues/1/scores"],
    ["GET", "/api/v1/leagues/1/schedule"],
    ["POST", "/api/v1/leagues/1/schedule", { firstWeek: "2026-11-30", weeks: 10 }],
    ["DELETE", "/api/v1/leagues/1/schedule"],
    ["GET", "/api/v1/leagues/1/matchups/1"],
    ["GET", "/api/v1/leagues/1/standings"],
    ["GET", "/api/v1/leagues/1/history"],
    ["GET", "/api/v1/leagues/1/draft"],
    ["PUT", "/api/v1/leagues/1/draft", { rounds: 3 }],
    ["DELETE", "/api/v1/leagues/1/draft"],
    ["PUT", "/api/v1/leagues/1/draft/order", {}],
    ["POST", "/api/v1/leagues/1/draft/start"],
    ["POST", "/api/v1/leagues/1/draft/pause"],
    ["POST", "/api/v1/leagues/1/draft/resume"],
    ["POST", "/api/v1/leagues/1/draft/picks", { playerId: 1, pick: 1 }],
    ["DELETE", "/api/v1/leagues/1/draft/picks/last"],
    ["PUT", "/api/v1/leagues/1/teams/1/draft/autopick", { on: true }],
    ["GET", "/api/v1/leagues/1/teams/1/draft/queue"],
    ["PUT", "/api/v1/leagues/1/teams/1/draft/queue", { playerIds: [1] }],
    ["GET", "/api/v1/leagues/1/trades"],
    ["POST", "/api/v1/leagues/1/trades", { toTeamId: 2, give: {}, get: {} }],
    ["POST", "/api/v1/leagues/1/trades/1/accept", {}],
    ["POST", "/api/v1/leagues/1/trades/1/decline"],
    ["DELETE", "/api/v1/leagues/1/trades/1"],
    ["POST", "/api/v1/leagues/1/trades/1/approve"],
    ["POST", "/api/v1/leagues/1/trades/1/reject"],
    ["PUT", "/api/v1/leagues/1/trades/1/veto", { veto: true }],
    ["GET", "/api/v1/leagues/1/waivers"],
    ["POST", "/api/v1/leagues/1/waivers/claims", { playerId: 1 }],
    ["PUT", "/api/v1/leagues/1/waivers/claims/order", { claimIds: [1] }],
    ["PUT", "/api/v1/leagues/1/waivers/order", { teamIds: [1] }],
    ["PUT", "/api/v1/leagues/1/waivers/teams/1/budget", { faabLeft: 1 }],
    ["PATCH", "/api/v1/leagues/1/waivers/claims/1", { bid: 1 }],
    ["DELETE", "/api/v1/leagues/1/waivers/claims/1"],
    ["GET", "/api/v1/leagues/1/picks"],
    ["GET", "/api/v1/leagues/1/events"],
    ["GET", "/api/v1/leagues/1/feed"],
    ["GET", "/api/v1/leagues/1/feed/items/1"],
    ["POST", "/api/v1/leagues/1/feed/posts", { body: "Hello" }],
    ["DELETE", "/api/v1/leagues/1/feed/items/1"],
    ["POST", "/api/v1/leagues/1/feed/items/1/comments", { body: "Hello" }],
    ["DELETE", "/api/v1/leagues/1/feed/comments/1"],
    ["PUT", "/api/v1/leagues/1/feed/items/1/reactions/%F0%9F%94%A5"],
    ["DELETE", "/api/v1/leagues/1/feed/items/1/reactions/%F0%9F%94%A5"],
    ["PUT", "/api/v1/leagues/1/feed/comments/1/reactions/%F0%9F%94%A5"],
    ["DELETE", "/api/v1/leagues/1/feed/comments/1/reactions/%F0%9F%94%A5"],
  ];

  it.each(requests)("%s %s answers 401", async (method, path, body) => {
    const res = await up.request(path, {
      method,
      ...(body ? { headers: json, body: JSON.stringify(body) } : {}),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthenticated" } });
  });
});

describe("changes from another site's pages", () => {
  const post = (origin: string | undefined) =>
    up.request("/api/v1/scoring/preview", {
      method: "POST",
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
      body: JSON.stringify({ stats: { points: 1 } }),
    });

  it("are refused, with a hint for the operator", async () => {
    const res = await post("https://evil.example");
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("forbidden");
    expect(body.error.message).toContain("APP_URL");
  });

  it("are accepted from the app's own address and from non-browser clients", async () => {
    expect((await post(TEST_ORIGIN)).status).toBe(200);
    expect((await post(undefined)).status).toBe(200);
  });

  it("does not apply to reads", async () => {
    const res = await up.request("/api/v1/health", { headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(200);
  });
});

describe("serving the web app", () => {
  let dir: string;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "tmmaculate-static-"));
    await writeFile(join(dir, "index.html"), "<title>shell</title>");
    await writeFile(join(dir, "app.js"), "console.log(1)");
    app = createApp({ ...signedOutDeps(), pingDb: async () => {}, staticDir: dir });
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
