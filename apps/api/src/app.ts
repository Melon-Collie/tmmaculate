import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  DEFAULT_NBA_RULES,
  ScoringRulesSchema,
  StatLineSchema,
  scoreStatLine,
} from "@tmmaculate/scoring";

export interface AppDeps {
  /** Rejects when the database cannot be reached. */
  pingDb: () => Promise<void>;
  /** Directory holding the built web app. When set, it is served at `/`. */
  staticDir?: string | undefined;
}

/** Every non-2xx response from the API has this shape. */
const ErrorSchema = z
  .object({
    error: z.object({
      code: z.enum(["invalid_request", "not_found", "internal_error"]),
      message: z.string(),
      /** Present for `invalid_request`: one entry per failed field. */
      issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .openapi("Error");

type ApiError = z.infer<typeof ErrorSchema>;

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
    rules: ScoringRulesSchema,
  })
  .openapi("ScoringPreviewResponse");

const scoringPreviewRoute = createRoute({
  method: "post",
  path: "/api/v1/scoring/preview",
  tags: ["scoring"],
  summary: "Score one stat line",
  description:
    "Returns the fantasy points a single-game stat line is worth. Uses the default NBA rules unless `rules` is given.",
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

export function createApp({ pingDb, staticDir }: AppDeps) {
  const app = new OpenAPIHono({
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
    console.error(err);
    const body: ApiError = {
      error: { code: "internal_error", message: "Something went wrong on our side." },
    };
    return c.json(body, 500);
  });

  app.openapi(healthRoute, async (c) => {
    try {
      await pingDb();
      return c.json({ status: "ok", database: "up" } as const, 200);
    } catch {
      return c.json({ status: "degraded", database: "down" } as const, 503);
    }
  });

  app.openapi(scoringPreviewRoute, (c) => {
    const { stats, rules = DEFAULT_NBA_RULES } = c.req.valid("json");
    return c.json({ points: scoreStatLine(stats, rules), rules }, 200);
  });

  app.doc("/api/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "tmmaculate API",
      version: "0.0.0",
      description: "Public API for tmmaculate. Unstable until 1.0.",
    },
  });

  // Unknown API paths get a JSON 404, never the web app's HTML.
  app.all("/api/*", (c) => {
    const body: ApiError = {
      error: { code: "not_found", message: `No such endpoint: ${c.req.method} ${c.req.path}` },
    };
    return c.json(body, 404);
  });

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
