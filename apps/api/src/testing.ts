// Shared by tests. Not used by the app.
import { asc, eq } from "drizzle-orm";
import type { AppDeps } from "./app.ts";
import type { Db } from "./db/client.ts";
import { notices, users } from "./db/schema.ts";
import type { DraftService } from "./leagues/draft.ts";
import type { FeedService } from "./leagues/feed.ts";
import type { LineupService } from "./leagues/lineups.ts";
import type { MatchupService } from "./leagues/matchups.ts";
import type { RosterService } from "./leagues/rosters.ts";
import type { LeagueService } from "./leagues/service.ts";
import type { TradeService } from "./leagues/trades.ts";
import type { WaiverService } from "./leagues/waivers.ts";
import type { LiveService } from "./live/index.ts";
import type { EmailSettingsService } from "./notices/settings.ts";
import type { TokenService } from "./tokens.ts";

export const TEST_ORIGIN = "http://localhost:3000";

/** A service whose every method fails the test that calls it. */
const refusing = <T extends object>(name: string) =>
  new Proxy({} as T, {
    get: (_, method) => () => {
      throw new Error(`${name}.${String(method)} was called for a signed-out request`);
    },
  });

/**
 * Everything `createApp` needs besides the database ping, for tests that do
 * not involve accounts: nobody is ever signed in, and touching the league
 * or roster service is a test failure.
 */
export function signedOutDeps(): Omit<AppDeps, "pingDb"> {
  return {
    authHandler: () => new Response(null, { status: 404 }),
    getUser: async () => null,
    trustedOrigins: [TEST_ORIGIN],
    emailEnabled: false,
    leagues: refusing<LeagueService>("leagues"),
    rosters: refusing<RosterService>("rosters"),
    lineups: refusing<LineupService>("lineups"),
    matchups: refusing<MatchupService>("matchups"),
    draft: refusing<DraftService>("draft"),
    trades: refusing<TradeService>("trades"),
    waivers: refusing<WaiverService>("waivers"),
    feed: refusing<FeedService>("feed"),
    tokens: refusing<TokenService>("tokens"),
    emails: refusing<EmailSettingsService>("emails"),
    live: refusing<LiveService>("live"),
  };
}

/** A browser: it keeps the cookies it is given and sends them back. */
export function testBrowser(app: {
  request: (path: string, init?: RequestInit) => Response | Promise<Response>;
}) {
  const cookies = new Map<string, string>();

  async function request(
    method: string,
    path: string,
    body?: unknown,
    origin = TEST_ORIGIN,
  ): Promise<Response> {
    const res = await app.request(path, {
      method,
      headers: {
        origin,
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const header of res.headers.getSetCookie()) {
      const [pair = "", ...attributes] = header.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1);
      const expired = attributes.some((attribute) => /^\s*max-age=0$/i.test(attribute));
      if (expired || value === "") cookies.delete(name);
      else cookies.set(name, value);
    }
    return res;
  }

  return {
    get: (path: string) => request("GET", path),
    post: (path: string, body?: unknown) => request("POST", path, body),
    patch: (path: string, body: unknown) => request("PATCH", path, body),
    put: (path: string, body: unknown) => request("PUT", path, body),
    delete: (path: string) => request("DELETE", path),
    /** A post made by a page at another address in this browser. */
    postFrom: (origin: string, path: string, body?: unknown) => request("POST", path, body, origin),
    /** The same delete, but made by a page on another site in this browser. */
    deleteFrom: (origin: string, path: string) => request("DELETE", path, undefined, origin),
  };
}

/** Reads an event stream an event at a time. */
export function reading(res: Response) {
  if (!res.body) throw new Error("The response has no body");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  return {
    /** The next event as `[event, data]`, or null once the stream has ended. */
    async next(): Promise<[event: string, data: string] | null> {
      for (;;) {
        const end = buffer.indexOf("\n\n");
        if (end >= 0) {
          const lines = buffer.slice(0, end).split("\n");
          buffer = buffer.slice(end + 2);
          const field = (name: string) =>
            lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? "";
          return [field("event"), field("data")];
        }
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += value;
      }
    },
    close: () => reader.cancel(),
  };
}

/**
 * The notices written so far, oldest first, each as "Ben: on_the_clock
 * clock:1:2" with whatever more it says.
 */
export async function noticesOf(db: Db) {
  const rows = await db
    .select({ to: users.name, kind: notices.kind, key: notices.key, data: notices.data })
    .from(notices)
    .innerJoin(users, eq(users.id, notices.userId))
    .orderBy(asc(notices.id));
  return rows.map(({ to, kind, key, data }) => {
    const more = Object.keys(data).length > 0 ? ` ${JSON.stringify(data)}` : "";
    return `${to}: ${kind} ${key}${more}`;
  });
}
