// API tokens: a person's own, made and revoked from a signed-in browser.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { type AppEnv, errorBody, errorResponse } from "../http.ts";
import { MAX_TOKEN_NAME, MAX_TOKENS, REQUESTS_A_MINUTE, type TokenService } from "../tokens.ts";
import { body, type GetUser, invalid, json, signedInHere, unauthenticated } from "./shared.ts";

export interface TokenRouteDeps {
  getUser: GetUser;
  tokens: TokenService;
}

const AccessSchema = z.enum(["read", "write"]).openapi("TokenAccess", {
  description:
    '"read": the token makes no changes; requests other than GET are refused. "write": it does whatever its owner can.',
});

const TokenSchema = z
  .object({
    id: z.number().int(),
    name: z.string().openapi({ description: "What its owner calls it." }),
    access: AccessSchema,
    league: z.object({ id: z.number().int(), name: z.string() }).nullable().openapi({
      description:
        "The one league it is good for, through all its seasons. Null for a token that is its owner in every league.",
    }),
    ending: z.string().openapi({
      description: "The token's last four characters, to tell one from another.",
    }),
    createdAt: z.string().openapi({ format: "date-time" }),
    lastUsedAt: z.string().nullable().openapi({
      format: "date-time",
      description: "Kept to within a few minutes. Null until it is first used.",
    }),
  })
  .openapi("ApiToken");

const NewTokenSchema = TokenSchema.extend({
  token: z.string().openapi({
    description: "The token itself. This answer is the only place it ever is: keep it now.",
    example: "tmm_3q2-7wEAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRo",
  }),
}).openapi("NewApiToken");

const tokenId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "tokenId", in: "path" }, example: 1 });

const byToken = errorResponse(
  "The request carried an API token. Tokens are looked after in a browser.",
);

export function registerTokenRoutes(app: OpenAPIHono<AppEnv>, { getUser, tokens }: TokenRouteDeps) {
  app.openAPIRegistry.registerComponent("securitySchemes", "token", {
    type: "http",
    scheme: "bearer",
    description: `An API token, made on the account page and sent as \`Authorization: Bearer tmm_...\`. The request is then its owner's. A token made to read only is refused anything but GET, and one made for a single league anything outside it. One token may make ${REQUESTS_A_MINUTE} requests a minute.`,
  });

  /**
   * Someone signed in with a session, not a token: a stolen token must not be
   * able to make itself a successor, or end the others.
   */
  const requireSession = createMiddleware<AppEnv>(async (c, next) => {
    if (c.get("tokenUser")) {
      return c.json(
        errorBody("forbidden", "API tokens are made and revoked on your account page, signed in."),
        403,
      );
    }
    const user = await getUser(c.req.raw.headers);
    if (!user) return c.json(errorBody("unauthenticated", "Sign in to do that."), 401);
    c.set("user", user);
    return next();
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/tokens",
      tags: ["account"],
      summary: "Your API tokens",
      description: "Without the tokens themselves, which are only given when they are made.",
      security: signedInHere,
      middleware: [requireSession] as const,
      responses: {
        200: { description: "The oldest first.", content: json(z.array(TokenSchema)) },
        401: unauthenticated,
        403: byToken,
      },
    }),
    async (c) => c.json(await tokens.list(c.get("user")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/tokens",
      tags: ["account"],
      summary: "Make an API token",
      description: `A script that sends it as \`Authorization: Bearer <token>\` is you, in every league you are in. An account keeps ${MAX_TOKENS} at most.`,
      security: signedInHere,
      middleware: [requireSession] as const,
      request: {
        body: body(
          z.object({
            name: z.string().trim().min(1).max(MAX_TOKEN_NAME).openapi({ example: "Discord bot" }),
            access: AccessSchema,
            leagueId: z.number().int().positive().nullable().optional().openapi({
              description:
                "A league you are in, to make a token good for that league only: it reaches nothing but `/leagues/{leagueId}` and below, in any of the league's seasons, and `GET /me`. Left out, the token is you everywhere.",
            }),
          }),
        ),
      },
      responses: {
        201: { description: "The token, this once.", content: json(NewTokenSchema) },
        400: invalid,
        401: unauthenticated,
        403: byToken,
        404: errorResponse("You are in no such league."),
        409: errorResponse(`You already have ${MAX_TOKENS}.`),
      },
    }),
    async (c) => c.json(await tokens.create(c.get("user"), c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/me/tokens/{tokenId}",
      tags: ["account"],
      summary: "Revoke an API token",
      description: "Whatever still sends it is signed out at once.",
      security: signedInHere,
      middleware: [requireSession] as const,
      request: { params: z.object({ tokenId }) },
      responses: {
        204: { description: "It is gone." },
        401: unauthenticated,
        403: byToken,
        404: errorResponse("You have no such token."),
      },
    }),
    async (c) => {
      await tokens.revoke(c.get("user"), c.req.valid("param").tokenId);
      return c.body(null, 204);
    },
  );
}
