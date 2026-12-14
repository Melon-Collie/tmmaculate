import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  bonusesEarned,
  DEFAULT_NBA_RULES,
  ScoringRulesSchema,
  StatLineSchema,
  scoreStatLine,
} from "@tmmaculate/scoring";
import { type ApiError, type AppEnv, ErrorSchema, errorBody, STATUS_OF } from "./http.ts";
import { LeagueError } from "./leagues/service.ts";
import { type DraftRouteDeps, registerDraftRoutes } from "./routes/draft.ts";
import { type EmailRouteDeps, registerEmailRoutes } from "./routes/emails.ts";
import { type FeedRouteDeps, registerFeedRoutes } from "./routes/feed.ts";
import { type LeagueRouteDeps, registerLeagueRoutes } from "./routes/leagues.ts";
import { type LineupRouteDeps, registerLineupRoutes } from "./routes/lineups.ts";
import { type LiveRouteDeps, registerLiveRoutes } from "./routes/live.ts";
import { type MatchupRouteDeps, registerMatchupRoutes } from "./routes/matchups.ts";
import { type RosterRouteDeps, registerRosterRoutes } from "./routes/rosters.ts";
import { registerTokenRoutes, type TokenRouteDeps } from "./routes/tokens.ts";
import { registerTradeRoutes, type TradeRouteDeps } from "./routes/trades.ts";
import { registerWaiverRoutes, type WaiverRouteDeps } from "./routes/waivers.ts";
import { bearerOf } from "./tokens.ts";

export interface AppDeps
  extends LeagueRouteDeps,
    RosterRouteDeps,
    LineupRouteDeps,
    MatchupRouteDeps,
    DraftRouteDeps,
    TradeRouteDeps,
    WaiverRouteDeps,
    FeedRouteDeps,
    TokenRouteDeps,
    EmailRouteDeps,
    LiveRouteDeps {
  /** Rejects when the database cannot be reached. */
  pingDb: () => Promise<void>;
  /** Directory holding the built web app. When set, it is served at `/`. */
  staticDir?: string | undefined;
  /** Answers everything under /api/auth: sign-up, sign-in, sign-out, the session. */
  authHandler: (request: Request, connectionAddress?: string) => Response | Promise<Response>;
  /**
   * The origins a browser may send changes from: the app's own address, plus
   * a dev server's. A change from a page anywhere else is refused.
   */
  trustedOrigins: string[];
  /** Whether this installation can send email. */
  emailEnabled: boolean;
  /** Whether making an account takes an invite link right now. Left out: never. */
  signUpNeedsInvite?: () => Promise<boolean>;
}

const HealthSchema = z
  .object({
    status: z.enum(["ok", "degraded"]),
    database: z.enum(["up", "down"]),
  })
  .openapi("Health");

const healthRoute = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["meta"],
  summary: "Service health",
  responses: {
    200: {
      description: "The service and its database are reachable.",
      content: { "application/json": { schema: HealthSchema } },
    },
    503: {
      description: "The service is up but its database is not reachable.",
      content: { "application/json": { schema: HealthSchema } },
    },
  },
});

const ScoringPreviewRequestSchema = z
  .object({
    stats: StatLineSchema,
    rules: ScoringRulesSchema.optional(),
  })
  .openapi("ScoringPreviewRequest");

const ScoringPreviewResponseSchema = z
  .object({
    points: z.number(),
    bonuses: z.array(z.string()).openapi({
      description: "Names of the bonuses the stat line earned.",
      example: ["Double-double"],
    }),
    rules: ScoringRulesSchema,
  })
  .openapi("ScoringPreviewResponse");

const scoringPreviewRoute = createRoute({
  method: "post",
  path: "/api/v1/scoring/preview",
  tags: ["scoring"],
  summary: "Score one stat line",
  description:
    "Returns the fantasy points a single-game stat line is worth and the bonuses it earns. Uses the default NBA rules unless `rules` is given.",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: ScoringPreviewRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "The points and the rules that produced them.",
      content: { "application/json": { schema: ScoringPreviewResponseSchema } },
    },
    400: {
      description: "The request body is not a valid stat line or rule set.",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

const InstanceSchema = z
  .object({
    emailEnabled: z.boolean().openapi({
      description:
        "Whether this installation can send email. If not, addresses are not verified and a forgotten password cannot be reset.",
    }),
    signUp: z.enum(["open", "invite"]).openapi({
      description:
        'Who can make an account. "open": anyone. "invite": only someone who signs up from a league\'s invite link.',
    }),
  })
  .openapi("Instance");

const instanceRoute = createRoute({
  method: "get",
  path: "/api/v1/instance",
  tags: ["meta"],
  summary: "What this installation offers",
  responses: {
    200: {
      description: "Settings of this installation that change what an app should show.",
      content: { "application/json": { schema: InstanceSchema } },
    },
  },
});

const CHANGES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createApp({
  pingDb,
  staticDir,
  authHandler,
  trustedOrigins,
  emailEnabled,
  signUpNeedsInvite = async () => false,
  getUser,
  leagues,
  rosters,
  lineups,
  matchups,
  draft,
  trades,
  waivers,
  feed,
  tokens,
  emails,
  live,
  liveTimings,
}: AppDeps) {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (result.success) return;
      const body: ApiError = {
        error: {
          code: "invalid_request",
          message: "The request failed validation.",
          issues: result.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      };
      return c.json(body, 400);
    },
  });

  app.onError((err, c) => {
    if (err instanceof LeagueError) {
      return c.json(errorBody(err.code, err.message), STATUS_OF[err.code]);
    }
    console.error(err);
    return c.json(errorBody("internal_error", "Something went wrong on our side."), 500);
  });

  // Sessions are cookies, which a browser sends along with requests made by
  // any page. So a change is only accepted from our own pages. Requests with
  // no Origin header do not come from a browser page and are let through.
  app.use("/api/v1/*", async (c, next) => {
    const origin = c.req.header("origin");
    if (CHANGES.has(c.req.method) && origin !== undefined && !trustedOrigins.includes(origin)) {
      return c.json(
        errorBody(
          "forbidden",
          `Requests from ${origin} are not accepted. If that is this app's own address, set APP_URL to it.`,
        ),
        403,
      );
    }
    return next();
  });

  // A request that carries an API token is its owner's, whatever cookies came
  // with it. Looked up once here, for every route.
  app.use("/api/v1/*", async (c, next) => {
    const sent = bearerOf(c.req.header("authorization"));
    if (sent === null) return next();
    const token = await tokens.userOf(sent);
    if (!token) {
      return c.json(
        errorBody("unauthenticated", "That API token is not valid. It may have been revoked."),
        401,
      );
    }
    const wait = tokens.spend(token.id);
    if (wait !== null) {
      c.header("Retry-After", String(wait));
      return c.json(
        errorBody(
          "rate_limited",
          `Too many requests with this API token. Try again in ${wait} seconds.`,
        ),
        429,
      );
    }
    if (token.access === "read" && CHANGES.has(c.req.method)) {
      return c.json(
        errorBody(
          "forbidden",
          "This API token can only read. Make one that can also write on your account page.",
        ),
        403,
      );
    }
    if (
      token.leagueId !== null &&
      !(await tokens.reaches(token.leagueId, c.req.method, c.req.path))
    ) {
      return c.json(
        errorBody(
          "forbidden",
          "This API token is good for one league only, and this is outside it.",
        ),
        403,
      );
    }
    c.set("tokenUser", token.user);
    return next();
  });

  // Better Auth does its own origin checks, rate limiting and error responses.
  app.on(["GET", "POST"], "/api/auth/*", (c) =>
    authHandler(c.req.raw, c.env?.incoming?.socket.remoteAddress),
  );

  app.openapi(healthRoute, async (c) => {
    try {
      await pingDb();
      return c.json({ status: "ok", database: "up" } as const, 200);
    } catch {
      return c.json({ status: "degraded", database: "down" } as const, 503);
    }
  });

  app.openapi(instanceRoute, async (c) =>
    c.json(
      {
        emailEnabled,
        signUp: (await signUpNeedsInvite()) ? ("invite" as const) : ("open" as const),
      },
      200,
    ),
  );

  app.openapi(scoringPreviewRoute, (c) => {
    const { stats, rules = DEFAULT_NBA_RULES } = c.req.valid("json");
    return c.json(
      {
        points: scoreStatLine(stats, rules),
        bonuses: bonusesEarned(stats, rules).map((bonus) => bonus.name),
        rules,
      },
      200,
    );
  });

  registerLeagueRoutes(app, { getUser, leagues });
  registerRosterRoutes(app, { getUser, rosters });
  registerLineupRoutes(app, { getUser, lineups });
  registerMatchupRoutes(app, { getUser, matchups });
  registerDraftRoutes(app, { getUser, draft });
  registerTradeRoutes(app, { getUser, trades });
  registerWaiverRoutes(app, { getUser, waivers });
  registerFeedRoutes(app, { getUser, feed });
  registerTokenRoutes(app, { getUser, tokens });
  registerEmailRoutes(app, { getUser, emails });
  registerLiveRoutes(app, { getUser, live, ...(liveTimings ? { liveTimings } : {}) });

  app.doc("/api/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "tmmaculate API",
      version: "0.0.0",
      description:
        "Public API for tmmaculate. Unstable until 1.0. A script signs in with an API token, made on the account page and sent as `Authorization: Bearer <token>`. Signing up, in and out in a browser is under /api/auth, documented at /api/auth/reference.",
    },
  });

  // Unknown API paths get a JSON 404, never the web app's HTML.
  app.all("/api/*", (c) =>
    c.json(errorBody("not_found", `No such endpoint: ${c.req.method} ${c.req.path}`), 404),
  );

  if (staticDir) {
    app.use("*", serveStatic({ root: staticDir }));
    // Client-side routes fall back to the app shell. A path that names a file
    // (has an extension) and was not found above is a real 404, so a missing
    // script never comes back as HTML.
    app.get("*", async (c) => {
      if (/\.[^/]+$/.test(c.req.path)) return c.notFound();
      return c.html(await readFile(join(staticDir, "index.html"), "utf8"));
    });
  }

  return app;
}
