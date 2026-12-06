// The stream itself, with a made-up league behind it: no database.
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { LeagueError } from "../leagues/access.ts";
import type { LiveListener, LiveService } from "../live/index.ts";
import { reading, signedOutDeps } from "../testing.ts";
import type { LiveTimings } from "./live.ts";

const ANA = { id: "ana", name: "Ana", email: "ana@example.com", emailVerified: true };

/** The app with Ana signed in and a league 1 she can watch. */
function setup(liveTimings: LiveTimings = { pingMs: 60_000, maxMs: 60_000 }) {
  const listeners = new Set<LiveListener>();
  const live: LiveService = {
    async watch(_viewer, leagueId) {
      if (leagueId !== 1) throw new LeagueError("not_found", "No such league.");
      return (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      };
    },
  };
  const app = createApp({
    ...signedOutDeps(),
    pingDb: async () => {},
    getUser: async () => ANA,
    live,
    liveTimings,
  });
  return {
    app,
    listeners,
    /** The one stream that is open. */
    get listener() {
      const [only] = listeners;
      if (!only) throw new Error("Nobody is watching");
      return only;
    },
  };
}

describe("GET /api/v1/leagues/{leagueId}/events", () => {
  it("opens a stream and says it is ready", async () => {
    const { app, listeners } = setup();
    const res = await app.request("/api/v1/leagues/1/events");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("x-accel-buffering")).toBe("no");

    const stream = reading(res);
    expect(await stream.next()).toEqual(["ready", "{}"]);
    expect(listeners.size).toBe(1);
    await stream.close();
  });

  it("passes on what the watcher is told, in order", async () => {
    const context = setup();
    const stream = reading(await context.app.request("/api/v1/leagues/1/events"));
    await stream.next();

    context.listener.tell("feed");
    expect(await stream.next()).toEqual(["change", '{"what":"feed"}']);
    context.listener.tell("league");
    expect(await stream.next()).toEqual(["change", '{"what":"league"}']);
    context.listener.tell("stats");
    expect(await stream.next()).toEqual(["change", '{"what":"stats"}']);
    await stream.close();
  });

  it("says a thing once when it is told twice before it can send, and league covers the rest", async () => {
    const context = setup();
    const stream = reading(await context.app.request("/api/v1/leagues/1/events"));
    await stream.next();

    context.listener.tell("feed");
    context.listener.tell("feed");
    context.listener.tell("stats");
    expect(await stream.next()).toEqual(["change", '{"what":"feed"}']);
    expect(await stream.next()).toEqual(["change", '{"what":"stats"}']);

    context.listener.tell("feed");
    context.listener.tell("league");
    context.listener.tell("stats");
    expect(await stream.next()).toEqual(["change", '{"what":"league"}']);

    // Nothing was left over from that.
    context.listener.tell("feed");
    expect(await stream.next()).toEqual(["change", '{"what":"feed"}']);
    await stream.close();
  });

  it("stops watching when the page goes away", async () => {
    const context = setup();
    const stream = reading(await context.app.request("/api/v1/leagues/1/events"));
    await stream.next();
    expect(context.listeners.size).toBe(1);

    await stream.close();
    await expect.poll(() => context.listeners.size).toBe(0);
  });

  it("pings while there is nothing to say", async () => {
    const context = setup({ pingMs: 10, maxMs: 60_000 });
    const stream = reading(await context.app.request("/api/v1/leagues/1/events"));
    await stream.next();

    expect(await stream.next()).toEqual(["ping", "{}"]);
    expect(await stream.next()).toEqual(["ping", "{}"]);
    context.listener.tell("league");
    expect(await stream.next()).toEqual(["change", '{"what":"league"}']);
    await stream.close();
  });

  it("ends after its time, and stops watching", async () => {
    const context = setup({ pingMs: 60_000, maxMs: 30 });
    const stream = reading(await context.app.request("/api/v1/leagues/1/events"));
    expect(await stream.next()).toEqual(["ready", "{}"]);

    let last = await stream.next();
    while (last?.[0] === "ping") last = await stream.next();
    expect(last).toBeNull();
    expect(context.listeners.size).toBe(0);
  });

  it("ends when the hub ends it", async () => {
    const context = setup();
    const stream = reading(await context.app.request("/api/v1/leagues/1/events"));
    await stream.next();

    context.listener.end();
    expect(await stream.next()).toBeNull();
    expect(context.listeners.size).toBe(0);
  });

  it("answers 404 with the usual error for a league the viewer cannot watch", async () => {
    const { app, listeners } = setup();
    const res = await app.request("/api/v1/leagues/2/events");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "No such league." } });
    expect(listeners.size).toBe(0);
  });

  it("is in the OpenAPI document as an event stream", async () => {
    const { app } = setup();
    const doc = (await (await app.request("/api/openapi.json")).json()) as {
      paths: Record<string, { get: { responses: Record<string, { content: object }> } }>;
    };
    const route = doc.paths["/api/v1/leagues/{leagueId}/events"]?.get;
    expect(Object.keys(route?.responses[200]?.content ?? {})).toEqual(["text/event-stream"]);
  });
});
