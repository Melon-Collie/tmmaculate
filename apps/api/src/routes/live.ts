// The stream a page holds open to hear that its league changed. Who may
// watch is checked in ../live/index.ts; the hub there decides who is told.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { streamSSE } from "hono/streaming";
import type { AppEnv } from "../http.ts";
import type { LiveEvent, LiveService } from "../live/index.ts";
import {
  createRequireUser,
  type GetUser,
  leagueId,
  noLeague,
  signedIn,
  unauthenticated,
} from "./shared.ts";

export interface LiveTimings {
  /** With nothing to say for this long, the stream says so, which keeps it open. */
  pingMs: number;
  /**
   * A stream ends after this long and the page opens a new one. That is when
   * it is checked again that the person is signed in and still has a team.
   */
  maxMs: number;
}

export const LIVE_TIMINGS: LiveTimings = { pingMs: 20_000, maxMs: 15 * 60_000 };

/** How long a page waits before it opens a stream again, which the stream tells it. */
const RETRY_MS = 2000;

export interface LiveRouteDeps {
  getUser: GetUser;
  live: LiveService;
  liveTimings?: LiveTimings;
}

export function registerLiveRoutes(
  app: OpenAPIHono<AppEnv>,
  { getUser, live, liveTimings = LIVE_TIMINGS }: LiveRouteDeps,
) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/events",
      tags: ["live"],
      summary: "Hear when the league changes",
      description: [
        "A stream of server-sent events (`text/event-stream`) that says when something in the league changed, so that whatever shows it can be loaded again. It says where to look, never what happened: what you are allowed to see is decided by the routes you then call.",
        "",
        "Events:",
        "",
        "- `ready`, once, when the stream is open. Data: `{}`.",
        '- `change`. Data: `{"what": "league"}` when anything in the league may have changed (rosters, the draft, trades, lineups, settings, its feed); `{"what": "feed"}` when only posts, comments or reactions in its feed did; `{"what": "stats"}` when NBA games or stat lines changed, which moves live scores.',
        "- `ping`, every 20 seconds in which nothing else was sent.",
        "",
        "A change only some teams may know about (an offer between two teams, a waiver claim, a draft queue) is told to those teams only.",
        "",
        "The stream ends after 15 minutes; open it again, as a browser's `EventSource` does by itself. Events sent while no stream was open are not kept, so load everything again after reopening. One account can hold 10 streams; opening another ends the oldest.",
      ].join("\n"),
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: {
          description: "The stream.",
          content: {
            "text/event-stream": {
              schema: z.string().openapi({
                example:
                  'retry: 2000\nevent: ready\ndata: {}\n\nevent: change\ndata: {"what":"league"}\n\n',
              }),
            },
          },
        },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => {
      // Refused before anything is streamed, so a page that may not watch
      // gets a plain error and does not keep trying.
      const start = await live.watch(c.get("user"), c.req.valid("param").leagueId);

      // Some proxies hold a response back to compress or batch it.
      c.header("X-Accel-Buffering", "no");
      return streamSSE(c, async (stream) => {
        const waiting = new Set<LiveEvent>();
        let open = true;
        let wake = () => {};
        const end = () => {
          open = false;
          wake();
        };
        const stop = start({
          tell(what) {
            waiting.add(what);
            wake();
          },
          end,
        });
        stream.onAbort(end);
        const endsAt = Date.now() + liveTimings.maxMs;

        try {
          await stream.writeSSE({ event: "ready", data: "{}", retry: RETRY_MS });
          while (open) {
            const left = endsAt - Date.now();
            if (left <= 0) break;
            if (waiting.size === 0) {
              const quiet = await new Promise<boolean>((resolve) => {
                const timer = setTimeout(() => resolve(true), Math.min(liveTimings.pingMs, left));
                wake = () => {
                  clearTimeout(timer);
                  resolve(false);
                };
              });
              wake = () => {};
              // An event with no data is never handed to the page, so a ping has some.
              if (quiet && open) await stream.writeSSE({ event: "ping", data: "{}" });
              continue;
            }
            // "league" covers the other two.
            const whats = waiting.has("league") ? (["league"] as const) : [...waiting];
            waiting.clear();
            for (const what of whats) {
              await stream.writeSSE({ event: "change", data: JSON.stringify({ what }) });
            }
          }
        } finally {
          stop();
        }
      });
    },
  );
}
