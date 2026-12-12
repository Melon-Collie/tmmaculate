// Trades between teams of a league. The rules live in ../leagues/trades.ts; a
// `LeagueError` thrown there becomes the matching error response in the
// app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import type { TradeService } from "../leagues/trades.ts";
import { PositionsSchema } from "./rosters.ts";
import {
  body,
  createRequireUser,
  type GetUser,
  invalid,
  json,
  leagueId,
  noLeague,
  signedIn,
  TradeReviewSchema,
  unauthenticated,
} from "./shared.ts";

export interface TradeRouteDeps {
  getUser: GetUser;
  trades: TradeService;
}

const tradeId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "tradeId", in: "path" }, example: 1 });

const team = z.object({ id: z.number().int(), name: z.string() });
const Season = z.number().int().openapi({
  description: "The NBA season by the year it ends in: 2027 is 2026-27.",
  example: 2027,
});

const PlayerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  positions: PositionsSchema,
  nbaTeam: z.string().nullable(),
});

export const TradeSideSchema = z
  .object({
    team,
    players: z.array(PlayerSchema).openapi({ description: "The players it gives the other team." }),
    picks: z
      .array(
        z.object({
          season: Season,
          round: z.number().int(),
          originalTeam: team.openapi({
            description: "The team the pick started out with, whose place in the order it keeps.",
          }),
        }),
      )
      .openapi({ description: "The draft picks it gives the other team." }),
    drops: z.array(PlayerSchema).openapi({
      description: "The players it releases to make room for what it gets.",
    }),
  })
  .openapi("TradeSide");

const TradeSchema = z
  .object({
    id: z.number().int(),
    status: z
      .enum([
        "proposed",
        "accepted",
        "completed",
        "declined",
        "withdrawn",
        "rejected",
        "vetoed",
        "void",
      ])
      .openapi("TradeStatus", {
        description:
          '"proposed": waiting for the other team. "accepted": agreed, and waiting for the commissioner or for the league\'s time to vote it down. "completed": the players and picks have moved. The rest ended without that: "declined" by the other team, "withdrawn" by the one that proposed it, "rejected" by the commissioner, "vetoed" by the league, or "void" because it could no longer be carried out.',
      }),
    from: TradeSideSchema.openapi({ description: "The team that proposed it." }),
    to: TradeSideSchema,
    review: TradeReviewSchema.nullable().openapi({
      description:
        "How it is reviewed, as the league had it when it was accepted. Null before that.",
    }),
    proposedAt: z.string().openapi({ format: "date-time" }),
    acceptedAt: z.string().nullable().openapi({ format: "date-time" }),
    reviewEndsAt: z.string().nullable().openapi({
      format: "date-time",
      description:
        "For a trade the league reviews: when it goes through unless it is voted down first. Nothing happens at that moment on its own: the next request to the league carries the trade out as of then.",
    }),
    closedAt: z.string().nullable().openapi({
      format: "date-time",
      description: "When it was completed or ended some other way.",
    }),
    reason: z.string().nullable().openapi({ description: "Why it is void." }),
    counterTo: z.number().int().nullable().openapi({
      description: "The id of the offer this one answers, for a counter-offer.",
    }),
    vetoes: z
      .object({
        count: z.number().int(),
        needed: z.number().int().openapi({
          description: "How many stop the trade: half of the teams that are not in it, rounded up.",
        }),
        mine: z.boolean().openapi({ description: "Whether you have voted against it." }),
      })
      .nullable()
      .openapi({ description: "For a trade the league reviews: the votes against it." }),
    can: z
      .object({
        accept: z.boolean(),
        decline: z.boolean(),
        withdraw: z.boolean(),
        decide: z.boolean().openapi({ description: "Approve or reject it, as the commissioner." }),
        veto: z.boolean().openapi({ description: "Vote against it, or take that vote back." }),
      })
      .openapi({ description: "What you may do with it now." }),
  })
  .openapi("Trade");

const PickRefSchema = z
  .object({
    season: Season,
    round: z.number().int().min(1).max(30),
    originalTeamId: z.number().int().positive().openapi({
      description: "The team the pick started out with, whoever has it now.",
    }),
  })
  .openapi("PickRef");

const PlayerIds = z.array(z.number().int().positive()).max(30);
const OfferSchema = z
  .object({
    playerIds: PlayerIds.optional(),
    picks: z.array(PickRefSchema).max(30).optional(),
  })
  .openapi("TradeOffer");

const noTrade = errorResponse("No such league or trade, or the trade is not yours to see.");
const tradeBody = { 200: { description: "The trade as it is now.", content: json(TradeSchema) } };

export function registerTradeRoutes(app: OpenAPIHono<AppEnv>, { getUser, trades }: TradeRouteDeps) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/trades",
      tags: ["trades"],
      summary: "The league's trades",
      description:
        "The offers your own team made or got, and every trade two teams agreed on. Offers between other teams are theirs alone until accepted.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: {
          description: "The ones still open first, then the latest 30 that ended.",
          content: json(
            z
              .object({
                trades: z.array(TradeSchema),
                myTeamId: z.number().int(),
                tradeReview: TradeReviewSchema,
                tradeReviewHours: z.number().int(),
                tradeDeadline: z.string().nullable(),
                closed: z.string().nullable().openapi({
                  description: "Null when trades can be proposed; otherwise why not.",
                }),
              })
              .openapi("LeagueTrades"),
          ),
        },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => c.json(await trades.list(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/trades",
      tags: ["trades"],
      summary: "Offer another team a trade",
      description:
        "For your own team: the commissioner cannot trade for someone else. Both teams have to give something, a player or a draft pick. Picks can be traded for this season's draft until it starts and for next season's. If the trade would leave your team with more players than the league allows, name the ones you would drop. Trades are closed while a draft is under way.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              toTeamId: z.number().int().positive().openapi({
                description: "The team the offer goes to.",
              }),
              give: OfferSchema.openapi({ description: "What your team gives." }),
              get: OfferSchema.openapi({ description: "What you ask for." }),
              dropPlayerIds: PlayerIds.optional().openapi({
                description:
                  "Players of yours to release when the trade goes through, to make room.",
              }),
              counterTo: z.number().int().positive().optional().openapi({
                description:
                  "An offer that team made yours and that is still open. It is declined as this one is made; if this one is refused, it stays as it was.",
              }),
            })
            .openapi("NewTrade"),
        ),
      },
      responses: {
        201: { description: "The offer.", content: json(TradeSchema) },
        400: invalid,
        401: unauthenticated,
        404: errorResponse("No such league or team."),
        409: errorResponse(
          "A team does not have what the trade says, your roster would be too full, or trades are closed.",
        ),
      },
    }),
    async (c) =>
      c.json(
        await trades.propose(c.get("user"), c.req.valid("param").leagueId, c.req.valid("json")),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/trades/{tradeId}/accept",
      tags: ["trades"],
      summary: "Accept a trade your team was offered",
      description:
        'What happens next is the league\'s `tradeReview` setting. "none": the trade goes through at once and comes back "completed". Otherwise it comes back "accepted" and waits for the commissioner, or for `reviewEndsAt`. If the trade would leave your team with more players than the league allows, name the ones you drop.',
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, tradeId }),
        body: body(
          z
            .object({
              dropPlayerIds: PlayerIds.optional().openapi({
                description: "Players of yours to release when the trade goes through.",
              }),
            })
            .openapi("TradeAcceptance"),
        ),
      },
      responses: {
        ...tradeBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("The trade was not offered to your team."),
        404: noTrade,
        409: errorResponse(
          "The trade is no longer open, a team no longer has what it says, or a roster would be too full.",
        ),
      },
    }),
    async (c) => {
      const { leagueId: league, tradeId: trade } = c.req.valid("param");
      return c.json(
        await trades.accept(c.get("user"), league, trade, c.req.valid("json").dropPlayerIds),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/trades/{tradeId}/decline",
      tags: ["trades"],
      summary: "Decline a trade your team was offered",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, tradeId }) },
      responses: {
        ...tradeBody,
        401: unauthenticated,
        403: errorResponse("The trade was not offered to your team."),
        404: noTrade,
        409: errorResponse("The trade is no longer open."),
      },
    }),
    async (c) => {
      const { leagueId: league, tradeId: trade } = c.req.valid("param");
      return c.json(await trades.decline(c.get("user"), league, trade), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/trades/{tradeId}",
      tags: ["trades"],
      summary: "Withdraw a trade your team offered",
      description: "Until the other team answers. The trade stays in the list as withdrawn.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, tradeId }) },
      responses: {
        ...tradeBody,
        401: unauthenticated,
        403: errorResponse("Your team did not offer the trade."),
        404: noTrade,
        409: errorResponse("The trade is no longer open."),
      },
    }),
    async (c) => {
      const { leagueId: league, tradeId: trade } = c.req.valid("param");
      return c.json(await trades.withdraw(c.get("user"), league, trade), 200);
    },
  );

  for (const [action, summary] of [
    ["approve", "Let a trade through"],
    ["reject", "Stop a trade"],
  ] as const) {
    app.openapi(
      createRoute({
        method: "post",
        path: `/api/v1/leagues/{leagueId}/trades/{tradeId}/${action}`,
        tags: ["trades"],
        summary,
        description:
          action === "approve"
            ? 'Commissioner only, in a league whose trades the commissioner reviews. The trade is carried out and comes back "completed", or "void" with a reason if it no longer can be.'
            : "Commissioner only, in a league whose trades the commissioner reviews.",
        security: signedIn,
        middleware: [requireUser] as const,
        request: { params: z.object({ leagueId, tradeId }) },
        responses: {
          ...tradeBody,
          401: unauthenticated,
          403: errorResponse("You are not the commissioner."),
          404: noTrade,
          409: errorResponse("The trade is not waiting for the commissioner."),
        },
      }),
      async (c) => {
        const { leagueId: league, tradeId: trade } = c.req.valid("param");
        return c.json(await trades.decide(c.get("user"), league, trade, action === "approve"), 200);
      },
    );
  }

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/trades/{tradeId}/veto",
      tags: ["trades"],
      summary: "Vote against a trade, or take the vote back",
      description:
        'For teams that are not in the trade, in a league that reviews trades by vote, until `reviewEndsAt`. When `vetoes.needed` teams have voted against it the trade ends as "vetoed".',
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, tradeId }),
        body: body(
          z
            .object({
              veto: z.boolean().openapi({ description: "False takes your vote back." }),
            })
            .openapi("TradeVeto"),
        ),
      },
      responses: {
        ...tradeBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("Your team is in the trade."),
        404: noTrade,
        409: errorResponse("The trade is not up for a vote."),
      },
    }),
    async (c) => {
      const { leagueId: league, tradeId: trade } = c.req.valid("param");
      return c.json(await trades.veto(c.get("user"), league, trade, c.req.valid("json").veto), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/picks",
      tags: ["trades"],
      summary: "Who owns the draft picks that can be traded",
      description:
        "This season's draft until it starts, and next season's. A pick is a round of a draft, named by the team it started out with.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: {
          description: "Every pick of each season, by round.",
          content: json(
            z
              .object({
                seasons: z.array(
                  z.object({
                    season: Season,
                    rounds: z.number().int().openapi({
                      description:
                        "How many rounds the draft has, as far as is known: a roster's worth until it is set up.",
                    }),
                    picks: z.array(
                      z.object({ round: z.number().int(), originalTeam: team, owner: team }),
                    ),
                  }),
                ),
              })
              .openapi("LeaguePicks"),
          ),
        },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => c.json(await trades.picks(c.get("user"), c.req.valid("param").leagueId), 200),
  );
}
