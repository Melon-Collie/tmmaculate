// Waiver claims. The rules live in ../leagues/waivers.ts; a `LeagueError`
// thrown there becomes the matching error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import type { WaiverService } from "../leagues/waivers.ts";
import { PositionsSchema } from "./rosters.ts";
import {
  body,
  createRequireUser,
  FreeAgentRuleSchema,
  type GetUser,
  invalid,
  json,
  leagueId,
  noLeague,
  signedIn,
  teamId,
  unauthenticated,
  WaiverTypeSchema,
} from "./shared.ts";

export interface WaiverRouteDeps {
  getUser: GetUser;
  waivers: WaiverService;
}

const claimId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "claimId", in: "path" }, example: 1 });

const PlayerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  positions: PositionsSchema,
  nbaTeam: z.string().nullable(),
});

const ClaimSchema = z
  .object({
    id: z.number().int(),
    player: PlayerSchema,
    drop: PlayerSchema.nullable().openapi({
      description: "The player the team releases if it gets this one.",
    }),
    bid: z.number().int().nullable().openapi({
      description: "What the team offers. Null in a league that does not settle waivers by bids.",
    }),
    status: z.enum(["pending", "won", "lost", "cancelled"]).openapi("ClaimStatus", {
      description:
        '"pending": waiting for its run. "won": the team got the player. "lost": it did not, and `reason` says why. "cancelled": the team took it back.',
    }),
    reason: z.string().nullable().openapi({ description: "Why it lost." }),
    runsAt: z.string().nullable().openapi({
      format: "date-time",
      description:
        "For a pending claim: the daily run that settles it, which is the first one after the player comes off waivers. Nothing happens at that moment on its own: the next request to the league settles the claim as of then. Null once it is settled.",
    }),
    createdAt: z.string().openapi({ format: "date-time" }),
    processedAt: z.string().nullable().openapi({ format: "date-time" }),
  })
  .openapi("WaiverClaim");

const WaiversSchema = z
  .object({
    type: WaiverTypeSchema,
    freeAgents: FreeAgentRuleSchema,
    waiverDays: z.number().int(),
    waiverHour: z.number().int(),
    faabBudget: z.number().int(),
    nextRunAt: z.string().nullable().openapi({
      format: "date-time",
      description:
        "The next daily run, at the league's `waiverHour`, US Eastern time. Null when the league has no waivers.",
    }),
    myTeamId: z.number().int(),
    closed: z.string().nullable().openapi({
      description: "Null when claims can be made; otherwise why not.",
    }),
    teams: z
      .array(
        z
          .object({
            team: z.object({ id: z.number().int(), name: z.string() }),
            priority: z.number().int().openapi({
              description: "Its place in the waiver order, 1 being served first.",
            }),
            faabLeft: z.number().int().nullable().openapi({
              description: "What it has left to bid with. Null in a league that does not use bids.",
            }),
          })
          .openapi("WaiverTeam"),
      )
      .openapi({ description: "Every team, in the waiver order." }),
    claims: z.array(ClaimSchema).openapi({
      description: "Your team's pending claims, the one it wants most first.",
    }),
    results: z.array(ClaimSchema).openapi({
      description: "Your team's latest 20 claims that were settled, newest first.",
    }),
  })
  .openapi("LeagueWaivers");

const DropPlayerId = z.number().int().positive().nullable();
const Bid = z.number().int().min(0).max(10000);

const waiversBody = {
  200: { description: "The league's waivers as they are now.", content: json(WaiversSchema) },
};
const noClaim = errorResponse("No such league, or no such claim of your team's.");
const closed = "The league has no waivers, is drafting, or its season is over.";

export function registerWaiverRoutes(
  app: OpenAPIHono<AppEnv>,
  { getUser, waivers }: WaiverRouteDeps,
) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/waivers",
      tags: ["waivers"],
      summary: "The league's waivers",
      description:
        "The waiver order and what each team has left to bid with, which everyone in the league sees, and your own team's claims, which nobody else does. A claim that wins shows up in the league's roster moves.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: { ...waiversBody, 401: unauthenticated, 404: noLeague },
    }),
    async (c) => c.json(await waivers.get(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/waivers/claims",
      tags: ["waivers"],
      summary: "Claim a player",
      description:
        "For your own team: the commissioner cannot claim for someone else. The player has to be one whose `claimRunsAt` is set in the league's player list. Claims are settled once a day. By priority, the team at the front of the waiver order gets the claim it wants most and goes to the back. By bids, the highest bid wins, equal bids go by the waiver order, and the winner pays its bid and goes to the back of that order. A claim loses if the team cannot pay its bid by then, has no room, or no longer has the player it said it would drop.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              playerId: z.number().int().positive(),
              dropPlayerId: DropPlayerId.optional().openapi({
                description:
                  "A player on your team to release if you get him. Needed when your roster is full.",
              }),
              bid: Bid.optional().openapi({
                description:
                  "At most what your team has left; 0 is allowed and the default. Only in a league that settles waivers by bids.",
              }),
            })
            .openapi("NewClaim"),
        ),
      },
      responses: {
        201: {
          description: "The league's waivers with the claim in.",
          content: json(WaiversSchema),
        },
        400: invalid,
        401: unauthenticated,
        404: errorResponse("No such league or player, or the player to drop is not on your team."),
        409: errorResponse(
          `The player is on a team or needs no claim, your team already has a claim in for him, the bid is more than it has, or its roster is full and nobody is named to drop. Or: ${closed}`,
        ),
      },
    }),
    async (c) =>
      c.json(
        await waivers.claim(c.get("user"), c.req.valid("param").leagueId, c.req.valid("json")),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/waivers/order",
      tags: ["waivers"],
      summary: "Set the waiver order",
      description:
        "Commissioner only. Puts the league's teams in this order, the first served first. Claims whose run has come are settled in the old order first.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              teamIds: z.array(z.number().int().positive()).max(30).openapi({
                description: "Every team of the league, once.",
              }),
            })
            .openapi("WaiverOrder"),
        ),
      },
      responses: {
        ...waiversBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("Only the commissioner can do that."),
        404: noLeague,
        409: errorResponse("The list is not the league's teams, or the league has no waivers."),
      },
    }),
    async (c) =>
      c.json(
        await waivers.setOrder(
          c.get("user"),
          c.req.valid("param").leagueId,
          c.req.valid("json").teamIds,
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/waivers/teams/{teamId}/budget",
      tags: ["waivers"],
      summary: "Set what a team has left to bid with",
      description:
        "Commissioner only, in a league that settles claims by bids. At most the league's `faabBudget`.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(z.object({ faabLeft: Bid }).openapi("WaiverBudget")),
      },
      responses: {
        ...waiversBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("Only the commissioner can do that."),
        404: errorResponse("No such league or team."),
        409: errorResponse("The league does not go by bids, or its budget is smaller."),
      },
    }),
    async (c) => {
      const { leagueId: id, teamId } = c.req.valid("param");
      return c.json(
        await waivers.setBudget(c.get("user"), id, teamId, c.req.valid("json").faabLeft),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/waivers/claims/order",
      tags: ["waivers"],
      summary: "Put your claims in order",
      description:
        "The order your team wants its pending claims in, the one it wants most first. By priority this decides which of them its turn goes to; by bids it decides between its own equal bids.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              claimIds: z.array(z.number().int().positive()).max(100).openapi({
                description: "Every pending claim of your team, once.",
              }),
            })
            .openapi("ClaimOrder"),
        ),
      },
      responses: {
        ...waiversBody,
        400: invalid,
        401: unauthenticated,
        404: noLeague,
        409: errorResponse(`The list is not your team's pending claims. Or: ${closed}`),
      },
    }),
    async (c) =>
      c.json(
        await waivers.reorder(
          c.get("user"),
          c.req.valid("param").leagueId,
          c.req.valid("json").claimIds,
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/leagues/{leagueId}/waivers/claims/{claimId}",
      tags: ["waivers"],
      summary: "Change a pending claim",
      description: "Send only what changes: the bid, or the player to drop.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, claimId }),
        body: body(
          z
            .object({
              dropPlayerId: DropPlayerId.optional().openapi({
                description: "Null to drop nobody.",
              }),
              bid: Bid.optional(),
            })
            .openapi("ClaimChanges"),
        ),
      },
      responses: {
        ...waiversBody,
        400: invalid,
        401: unauthenticated,
        404: noClaim,
        409: errorResponse(
          `The claim is settled, the bid is more than your team has, or its roster is full and nobody is named to drop. Or: ${closed}`,
        ),
      },
    }),
    async (c) => {
      const { leagueId: league, claimId: claim } = c.req.valid("param");
      return c.json(await waivers.change(c.get("user"), league, claim, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/waivers/claims/{claimId}",
      tags: ["waivers"],
      summary: "Cancel a pending claim",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, claimId }) },
      responses: {
        ...waiversBody,
        401: unauthenticated,
        404: noClaim,
        409: errorResponse(`The claim is already settled. Or: ${closed}`),
      },
    }),
    async (c) => {
      const { leagueId: league, claimId: claim } = c.req.valid("param");
      return c.json(await waivers.cancel(c.get("user"), league, claim), 200);
    },
  );
}
