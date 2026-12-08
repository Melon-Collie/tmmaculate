// Players and rosters inside a league. The rules live in
// ../leagues/rosters.ts; a `LeagueError` thrown there becomes the matching
// error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { StatLineSchema } from "@tmmaculate/scoring";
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
export const PositionsSchema = z.array(PositionSchema).openapi({
  description:
    'Every position he can be played at, the one his data source names first first: a wing listed "G-F" has both. Empty when it gives none we know.',
  example: ["G", "F"],
});

export const LeaguePlayerSchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    positions: PositionsSchema,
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
        games: z.number().int().openapi({
          description:
            "How many games of his own it is worked out from. None, for a rookie yet to play.",
        }),
        draftPick: z.number().int().nullable().openapi({
          description:
            "Set for a rookie: his place in the NBA draft, counted from the first pick. What rookies picked around there scored a game in the last two seasons then counts as ten games of his, next to the ones he has played. Null for everyone else, and for a rookie nobody drafted.",
        }),
      })
      .nullable()
      .openapi({
        description:
          'What the draft ranks him by: his fantasy points per game over this regular season and the two before it, where a game counts three times, twice or once by how recent its season is. Null when he played in none of them and is not a rookie with a place in the NBA draft, and in every list but the ones the draft uses: players sorted by "draft", and draft queues.',
      }),
    claimRunsAt: z.string().nullable().openapi({
      format: "date-time",
      description:
        "When a claim for him would be settled, for a player who can only be had by one: he is on waivers, or the league gives out all its free agents by claim. Null for a free agent the first team to add him gets, for a player on a team, and in lists that are not about who is free.",
    }),
  })
  .openapi("LeaguePlayer");

const PlayerGameSchema = z
  .object({
    id: z.number().int(),
    day: z.string().openapi({ format: "date", description: "The game day, US Eastern." }),
    startsAt: z.string().openapi({ format: "date-time" }),
    opponent: z.string().openapi({ description: "The other team's abbreviation.", example: "BOS" }),
    home: z.boolean().openapi({ description: "Whether the player's team is at home." }),
    stage: z.enum(["preseason", "regular", "cup_final", "play_in", "playoffs"]).openapi({
      description: 'What kind of game it is. Only "regular" games count toward season totals.',
    }),
    status: z.enum(["scheduled", "live", "final", "postponed", "cancelled"]),
  })
  .openapi("PlayerGame");

const PlayerDetailSchema = z
  .object({
    player: LeaguePlayerSchema.openapi({
      description:
        "As in the league's list of players, with `projection` and `claimRunsAt` filled in.",
    }),
    defaultPositions: z.array(PositionSchema).openapi({
      description:
        "The positions he has in a league whose commissioner has not changed them: the data source's, or this installation's correction of them.",
    }),
    positionsSet: z.boolean().openapi({
      description: "True when the league's commissioner gave him his positions in place of those.",
    }),
    jersey: z.string().nullable(),
    injury: z
      .object({
        status: LeaguePlayerSchema.shape.injury.unwrap(),
        comment: z.string().nullable().openapi({ description: "The data source's own note." }),
        expectedReturn: z.string().nullable().openapi({
          format: "date",
          description: "The day he is expected back, when the source gives one.",
        }),
      })
      .nullable()
      .openapi({ description: "What the injury report says. Null when he is not on it." }),
    seasons: z
      .array(
        z
          .object({
            season: z.number().int().openapi({
              description: "The year the season ends in: 2027 for 2026-27.",
            }),
            gamesPlayed: z.number().int(),
            minutes: z.number().int().openapi({ description: "Minutes in the games played." }),
            // His stats in those games, summed.
            totals: StatLineSchema,
            fantasyPoints: z.number().openapi({
              description: "Under this league's scoring rules.",
            }),
            fantasyPointsPerGame: z.number().nullable().openapi({
              description: "To one decimal place.",
            }),
          })
          .openapi("PlayerSeason"),
      )
      .openapi({
        description:
          "The regular seasons he was in a box score of, newest first. `totals` is his stats in the games he played, summed; a category that is left out is 0.",
      }),
    season: z.number().int().nullable().openapi({
      description:
        "The season `games` is of: the one asked for, or the latest there is. Null when there are no NBA games at all.",
    }),
    games: z
      .array(
        PlayerGameSchema.extend({
          teamScore: z.number().int().nullable().openapi({
            description: "The score of the team he played for. Null when the game has none.",
          }),
          opponentScore: z.number().int().nullable(),
          played: z.boolean().openapi({
            description: "False when he was listed for the game and did not play.",
          }),
          minutes: z.number().int().nullable().openapi({
            description: "Null when the data source does not say.",
          }),
          stats: StatLineSchema,
          fantasyPoints: z.number().openapi({
            description:
              "What the game is worth under this league's scoring rules. 0 when he did not play.",
          }),
        }).openapi("PlayerGameLine"),
      )
      .openapi({
        description:
          "That season's games he was in the box score of, of every kind, newest first. A game in progress is among them, with his line so far. In `stats`, a category that is left out is 0.",
      }),
    upcoming: z.array(PlayerGameSchema).openapi({
      description: "His NBA team's next ten games, soonest first. Empty when he has no team.",
    }),
  })
  .openapi("PlayerDetail");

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
      path: "/api/v1/leagues/{leagueId}/players/{playerId}",
      tags: ["rosters"],
      summary: "One NBA player, his games and what is next",
      description:
        "Who has him in this league, each of his regular seasons added up, one season game by game, and his NBA team's next games. Fantasy points are under the league's scoring rules.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, playerId }),
        query: z.object({
          season: z.coerce.number().int().min(1947).max(2200).optional().openapi({
            description:
              "The season to list the games of, by the year it ends in. Defaults to the latest.",
            example: 2027,
          }),
        }),
      },
      responses: {
        200: { description: "The player.", content: json(PlayerDetailSchema) },
        400: invalid,
        401: unauthenticated,
        404: errorResponse("No such league or player, or you do not have a team in the league."),
      },
    }),
    async (c) => {
      const { leagueId, playerId } = c.req.valid("param");
      return c.json(
        await rosters.player(c.get("user"), leagueId, playerId, c.req.valid("query")),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/players/{playerId}/positions",
      tags: ["rosters"],
      summary: "Say which positions a player has in this league",
      description:
        "For the commissioner, when the data source has a player wrong: a center it calls a forward, say. He fits the lineup slots of the positions given, in this league only, from now on; games already locked stay where they are. `null` goes back to what the data source says.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, playerId }),
        body: body(
          z.object({
            positions: z
              .array(PositionSchema)
              .min(1)
              .max(3)
              .refine((positions) => new Set(positions).size === positions.length, {
                message: "Name each position once.",
              })
              .nullable()
              .openapi({
                description:
                  "One to three of G, F and C, the one he should be placed at first first. Null for the data source's.",
                example: ["F", "C"],
              }),
          }),
        ),
      },
      responses: {
        200: { description: "The player, as he is now.", content: json(PlayerDetailSchema) },
        400: invalid,
        401: unauthenticated,
        403: errorResponse("You are not the commissioner, or the request came from another site."),
        404: errorResponse("No such league or player, or you do not have a team in the league."),
        409: errorResponse("The season is over."),
      },
    }),
    async (c) => {
      const { leagueId, playerId } = c.req.valid("param");
      const { positions } = c.req.valid("json");
      return c.json(await rosters.setPositions(c.get("user"), leagueId, playerId, positions), 200);
    },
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
