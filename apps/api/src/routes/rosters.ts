// Players and rosters inside a league. The rules live in
// ../leagues/rosters.ts; a `LeagueError` thrown there becomes the matching
// error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import type { RosterService } from "../leagues/rosters.ts";
import {
  body,
  createRequireUser,
  type GetUser,
  invalid,
  json,
  leagueId,
  noLeague,
  signedIn,
  teamId,
  unauthenticated,
} from "./shared.ts";

export interface RosterRouteDeps {
  getUser: GetUser;
  rosters: RosterService;
}

const playerId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "playerId", in: "path" }, example: 1 });

export const PositionSchema = z.enum(["G", "F", "C"]);

export const LeaguePlayerSchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    position: PositionSchema.nullable(),
    nbaTeam: z.string().nullable().openapi({
      description: "His NBA team's abbreviation. Null when he has no team.",
      example: "DEN",
    }),
    injury: z
      .enum(["out", "doubtful", "questionable", "probable", "day_to_day", "suspended", "other"])
      .nullable()
      .openapi({ description: "Null when he is not on the injury report." }),
    fantasyTeam: z
      .object({ id: z.number().int(), name: z.string() })
      .nullable()
      .openapi({ description: "The team in this league that has him. Null for a free agent." }),
    keeper: z.boolean().openapi({
      description:
        "Before a draft, his team has marked him to keep through it; afterwards, he was kept. Always false for a free agent.",
    }),
    gamesPlayed: z.number().int().openapi({
      description: "Regular season games he has played this season.",
    }),
    fantasyPoints: z.number().openapi({
      description: "His fantasy points in those games, under this league's scoring rules.",
    }),
    fantasyPointsPerGame: z.number().nullable().openapi({
      description: "The same per game played, to one decimal place. Null before his first game.",
    }),
    projection: z
      .object({
        pointsPerGame: z.number(),
        games: z.number().int().openapi({ description: "How many games it is worked out from." }),
      })
      .nullable()
      .openapi({
        description:
          'What the draft ranks him by: his fantasy points per game over this regular season and the two before it, where a game counts three times, twice or once by how recent its season is. Null when he played in none of them, and in every list but the ones the draft uses: players sorted by "draft", and draft queues.',
      }),
    claimRunsAt: z.string().nullable().openapi({
      format: "date-time",
      description:
        "When a claim for him would be settled, for a player who can only be had by one: he is on waivers, or the league gives out all its free agents by claim. Null for a free agent the first team to add him gets, for a player on a team, and in lists that are not about who is free.",
    }),
  })
  .openapi("LeaguePlayer");

const TeamRosterSchema = z
  .object({
    id: z.number().int(),
    leagueId: z.number().int(),
    name: z.string(),
    owner: z.object({ id: z.string(), name: z.string() }),
    rosterSize: z.number().int().openapi({
      description: "The most players the league lets a team hold.",
    }),
    keepers: z.number().int().openapi({
      description: "How many players the league lets a team keep going into a draft.",
    }),
    keepersOpen: z.boolean().openapi({
      description:
        "Whether keepers can be chosen now: the league has them and its draft has not started.",
    }),
    players: z.array(LeaguePlayerSchema).openapi({
      description: "Best first, by fantasy points this season.",
    }),
  })
  .openapi("TeamRoster");

const noTeam = errorResponse("No such league or team.");
const notYours = errorResponse("The team is not yours and you are not the commissioner.");

export function registerRosterRoutes(
  app: OpenAPIHono<AppEnv>,
  { getUser, rosters }: RosterRouteDeps,
) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/players",
      tags: ["rosters"],
      summary: "NBA players, as this league sees them",
      description:
        "Who has whom, and each player's fantasy points this regular season under the league's scoring rules.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        query: z.object({
          search: z.string().max(60).optional().openapi({
            description: "Part of a name. Accents and capitals do not matter.",
          }),
          position: PositionSchema.optional(),
          availability: z.enum(["all", "available", "rostered"]).optional().openapi({
            description:
              '"available" for free agents, "rostered" for players on a team. Defaults to "all".',
          }),
          sort: z.enum(["points", "average", "draft", "name"]).optional().openapi({
            description:
              'Season fantasy points (the default), fantasy points per game, or name. "draft" is the order an automatic draft pick goes by: `projection.pointsPerGame`, with players who have barely played after the rest.',
          }),
          limit: z.coerce.number().int().min(1).max(100).optional().openapi({
            description: "Defaults to 50.",
          }),
          offset: z.coerce.number().int().min(0).optional(),
        }),
      },
      responses: {
        200: {
          description: "One page of the players that match, and how many match in all.",
          content: json(
            z
              .object({ players: z.array(LeaguePlayerSchema), total: z.number().int() })
              .openapi("LeaguePlayerList"),
          ),
        },
        400: invalid,
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(
        await rosters.players(c.get("user"), c.req.valid("param").leagueId, c.req.valid("query")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}",
      tags: ["rosters"],
      summary: "One team and its roster",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, teamId }) },
      responses: {
        200: { description: "The team.", content: json(TeamRosterSchema) },
        401: unauthenticated,
        404: noTeam,
      },
    }),
    async (c) => {
      const { leagueId: league, teamId: team } = c.req.valid("param");
      return c.json(await rosters.team(c.get("user"), league, team), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/players",
      tags: ["rosters"],
      summary: "Add a free agent to a team",
      description:
        "First come, first served. Your own team, or any team if you are the commissioner. A player whose `claimRunsAt` is set has to be claimed instead (see the waivers routes); the commissioner can still put one on someone else's team.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(z.object({ playerId: z.number().int().positive() }).openapi("RosterAdd")),
      },
      responses: {
        201: { description: "The team with the player on it.", content: json(TeamRosterSchema) },
        400: invalid,
        401: unauthenticated,
        403: notYours,
        404: errorResponse("No such league, team or player."),
        409: errorResponse(
          "The player is on a team already, the roster is full, or he has to be claimed.",
        ),
      },
    }),
    async (c) => {
      const { leagueId: league, teamId: team } = c.req.valid("param");
      const { playerId: player } = c.req.valid("json");
      return c.json(await rosters.add(c.get("user"), league, team, player), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/keepers",
      tags: ["rosters"],
      summary: "Choose a team's keepers",
      description:
        "Says which of the team's players it keeps through the league's next draft, replacing what it said before. Your own team, or any team if you are the commissioner, until the draft starts. When it starts, every other player on the team is released and can be drafted. A team that names nobody keeps its best players by projection, up to the league's limit; each player kept costs the team its last pick.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(
          z
            .object({
              playerIds: z.array(z.number().int().positive()).max(30).openapi({
                description: "Players on the team, at most as many as the league's `keepers`.",
              }),
            })
            .openapi("Keepers"),
        ),
      },
      responses: {
        200: { description: "The team, with its keepers marked.", content: json(TeamRosterSchema) },
        400: invalid,
        401: unauthenticated,
        403: notYours,
        404: errorResponse("No such league or team, or a player is not on it."),
        409: errorResponse(
          "The league has no keepers, that is more than it allows, or its draft has started.",
        ),
      },
    }),
    async (c) => {
      const { leagueId: league, teamId: team } = c.req.valid("param");
      const { playerIds } = c.req.valid("json");
      return c.json(await rosters.setKeepers(c.get("user"), league, team, playerIds), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/players/{playerId}",
      tags: ["rosters"],
      summary: "Drop a player from a team",
      description:
        "He becomes a free agent at once. Your own team, or any team if you are the commissioner. A player in a trade that is agreed and has not gone through yet cannot be dropped; an offer with him in it that has no answer yet ends as void.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, teamId, playerId }) },
      responses: {
        200: { description: "The team without the player.", content: json(TeamRosterSchema) },
        401: unauthenticated,
        403: notYours,
        404: errorResponse("No such league or team, or the player is not on it."),
      },
    }),
    async (c) => {
      const { leagueId: league, teamId: team, playerId: player } = c.req.valid("param");
      return c.json(await rosters.drop(c.get("user"), league, team, player), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/moves",
      tags: ["rosters"],
      summary: "The league's latest adds, drops and traded players",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        query: z.object({
          limit: z.coerce.number().int().min(1).max(100).optional().openapi({
            description: "Defaults to 20.",
          }),
        }),
      },
      responses: {
        200: {
          description: "Newest first.",
          content: json(
            z
              .object({
                moves: z.array(
                  z
                    .object({
                      id: z.number().int(),
                      kind: z.enum(["add", "drop", "trade", "claim"]).openapi({
                        description: '"claim": the team won a waiver claim for him.',
                      }),
                      bid: z.number().int().nullable().openapi({
                        description:
                          "For a claim won with a bid: what the team paid. Null otherwise.",
                      }),
                      teamName: z.string().openapi({
                        description:
                          "The team's name when the move was made. For a trade, the team he went to.",
                      }),
                      fromTeamName: z.string().nullable().openapi({
                        description: "For a trade: the team he came from. Null otherwise.",
                      }),
                      player: z.object({ id: z.number().int(), name: z.string() }),
                      byCommissioner: z.boolean().openapi({
                        description:
                          "True when the commissioner made the move for someone else's team.",
                      }),
                      at: z.string().openapi({ format: "date-time" }),
                    })
                    .openapi("RosterMove"),
                ),
              })
              .openapi("RosterMoveList"),
          ),
        },
        400: invalid,
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(
        {
          moves: await rosters.moves(
            c.get("user"),
            c.req.valid("param").leagueId,
            c.req.valid("query").limit,
          ),
        },
        200,
      ),
  );
}
