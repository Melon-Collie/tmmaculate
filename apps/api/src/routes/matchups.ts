// Matchups: the season's schedule, one week's head-to-head, and the
// standings. The rules live in ../leagues/matchups.ts; a `LeagueError` thrown
// there becomes the matching error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import { MAX_PLAYOFF_TEAMS, MAX_SCHEDULE_WEEKS, type MatchupService } from "../leagues/matchups.ts";
import { isWeek } from "../leagues/weeks.ts";
import { FilledSlotsSchema } from "./lineups.ts";
import {
  body,
  createRequireUser,
  type GetUser,
  invalid,
  json,
  leagueId,
  noLeague,
  signedIn,
  unauthenticated,
} from "./shared.ts";

export interface MatchupRouteDeps {
  getUser: GetUser;
  matchups: MatchupService;
}

const matchupId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "matchupId", in: "path" }, example: 1 });

const StateSchema = z.enum(["upcoming", "open", "final"]).openapi("WeekState", {
  description:
    '"upcoming": the week has not begun. "open": it is being played and scores still move. "final": it has closed and its scores are frozen.',
});

export const MatchupKindSchema = z
  .enum(["regular", "playoff", "third_place"])
  .openapi("MatchupKind", {
    description:
      '"regular" is a regular season week. "playoff" is a bracket game, which knocks its loser out. "third_place" is the game between the semifinal losers.',
  });

export const winner = z.enum(["home", "away", "tie"]).nullable().openapi({
  description:
    "Null until the week has closed. Only a regular season matchup can be a tie: a playoff matchup with equal scores goes to the best single game, then to the better seed.",
});
export const tiebreak = z.enum(["best_game", "seed"]).nullable().openapi({
  description: "How a playoff matchup with equal scores was decided.",
});
const seed = z.number().int().nullable().openapi({
  description: "The team's playoff seed. Null in the regular season.",
});
export const playoff = z
  .object({ round: z.number().int(), rounds: z.number().int() })
  .nullable()
  .openapi({
    description: "Which playoff round this is, of how many. Null in the regular season.",
  });

export const MatchupSideSchema = z.object({
  team: z.object({ id: z.number().int(), name: z.string() }),
  score: z.number().nullable().openapi({
    description: "The team's lineup points for the week. Null until the week begins.",
  }),
  seed,
});

const ScheduleSchema = z
  .object({
    weeks: z
      .array(
        z.object({
          number: z.number().int().openapi({ description: "1 for the season's first week." }),
          start: z.string().openapi({ format: "date", description: "The Monday." }),
          end: z.string().openapi({ format: "date", description: "The Sunday." }),
          state: StateSchema,
          playoff,
          matchups: z
            .array(
              z.object({
                id: z.number().int(),
                kind: MatchupKindSchema,
                home: MatchupSideSchema,
                away: MatchupSideSchema,
                winner,
                tiebreak,
              }),
            )
            .openapi({
              description: "Empty for a playoff round whose teams are not known yet.",
            }),
          byes: z
            .array(z.object({ id: z.number().int(), name: z.string() }))
            .openapi({ description: "Teams with no opponent this week." }),
        }),
      )
      .openapi({
        description: "Empty until the commissioner makes the schedule. Playoff weeks come last.",
      }),
    playoffs: z
      .object({
        teams: z.number().int().openapi({ description: "How many teams make them." }),
        rounds: z.number().int(),
        reseed: z.boolean().openapi({
          description: "Whether each round is drawn again, best seed left against worst.",
        }),
        seeds: z
          .array(
            z.object({
              seed: z.number().int(),
              team: z.object({ id: z.number().int(), name: z.string() }),
            }),
          )
          .openapi({ description: "Empty until the regular season has ended." }),
        champion: z
          .object({ id: z.number().int(), name: z.string() })
          .nullable()
          .openapi({ description: "Null until the final has closed." }),
      })
      .nullable()
      .openapi({
        description: "Null when there is no schedule, or the season has no playoffs.",
      }),
    currentWeek: z.string().openapi({
      format: "date",
      description: "The week that is open now: the earliest a new schedule can start.",
    }),
    canEdit: z.boolean().openapi({
      description: "Whether you are the commissioner, who makes and discards the schedule.",
    }),
    canDiscard: z.boolean().openapi({
      description: "False when there is no schedule, or once its first week has closed.",
    }),
  })
  .openapi("LeagueSchedule");

const TeamSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  owner: z.object({ id: z.string(), name: z.string() }),
});

const MatchupLineupSchema = z.object({
  team: TeamSchema,
  seed,
  total: z.number(),
  bestGame: z.number().openapi({
    description: "Its best single game, which decides a playoff matchup with equal scores.",
  }),
  slots: FilledSlotsSchema,
});

const MatchupSchema = z
  .object({
    id: z.number().int(),
    leagueId: z.number().int(),
    kind: MatchupKindSchema,
    number: z.number().int().openapi({ description: "Which week of the season it is, from 1." }),
    playoff,
    week: z.object({
      start: z.string().openapi({ format: "date" }),
      end: z.string().openapi({ format: "date" }),
      closesAt: z.string().openapi({ format: "date-time" }),
    }),
    state: StateSchema,
    home: MatchupLineupSchema,
    away: MatchupLineupSchema,
    winner,
    tiebreak,
  })
  .openapi("Matchup");

const StandingsSchema = z
  .object({
    weeksPlayed: z
      .number()
      .int()
      .openapi({ description: "Regular season weeks that have closed." }),
    weeks: z.number().int().openapi({ description: "Regular season weeks in all." }),
    playoffTeams: z.number().int().openapi({
      description: "How many teams make the playoffs; 0 when there are none.",
    }),
    teams: z
      .array(
        z.object({
          rank: z.number().int().openapi({
            description: "1 for the top team. Teams level on everything share a rank.",
          }),
          team: TeamSchema,
          wins: z.number().int(),
          losses: z.number().int(),
          ties: z.number().int(),
          pointsFor: z.number(),
          pointsAgainst: z.number(),
          pointsLeft: z.number().nullable().openapi({
            description:
              "The points it left on the table in the weeks it had a matchup: the most it could have scored, with the best lineup there was among its players' games, less what it did. Null when none of those weeks has that written down.",
          }),
        }),
      )
      .openapi({
        description: "Best first: by wins with a tie as half a win, then by points scored.",
      }),
  })
  .openapi("LeagueStandings");

const chance = z.number().min(0).max(1);

const counted = {
  matchups: z.number().int(),
  won: z.number().int().openapi({ description: "How many of them the favorite won." }),
};

const ForecastRecordSchema = z
  .object({
    matchups: z.number().int().openapi({
      description: "The closed matchups whose forecast was written down when their week began.",
    }),
    favorites: z.object(counted).openapi({
      description:
        "Of those, the ones with a favorite and a winner: an even forecast and a tie are left out.",
    }),
    bands: z
      .array(
        z.object({
          from: z
            .number()
            .openapi({ description: "The favorite's chance, from this.", example: 0.6 }),
          to: z.number().openapi({ description: "Up to this.", example: 0.7 }),
          ...counted,
        }),
      )
      .openapi({
        description:
          "The same by how sure the forecast was of its favorite. Bands with no matchups are left out.",
      }),
    scoreError: z.number().nullable().openapi({
      description:
        "How far a team's score ended from the one forecast, on average, in points. Null with no matchups.",
    }),
  })
  .openapi("ForecastRecord");

const ForecastSchema = z
  .object({
    week: z.string().openapi({
      format: "date",
      description: "The Monday of the week it is about, the open one.",
    }),
    teams: z
      .array(
        z.object({
          team: z.object({ id: z.number().int(), name: z.string() }),
          score: z.number().openapi({ description: "What it has locked so far." }),
          projected: z.number().openapi({
            description: "The score it finishes on, on average over the weeks played out.",
          }),
        }),
      )
      .openapi({ description: "Every team of the league. Empty for a league that has ended." }),
    matchups: z
      .array(
        z.object({
          id: z.number().int(),
          home: chance.openapi({ description: "The home side's chance of winning, from 0 to 1." }),
          away: chance.openapi({ description: "The away side's. The two add up to 1." }),
        }),
      )
      .openapi({ description: "The week's matchups. Empty when the week has none." }),
  })
  .openapi("WeekForecast");

const OwnedTeam = z.object({
  id: z.number().int(),
  name: z.string(),
  owner: z.object({ id: z.string(), name: z.string() }),
});

const HistorySchema = z
  .object({
    seasons: z.array(
      z.object({
        leagueId: z.number().int(),
        season: z.number().int().openapi({ example: 2027 }),
        over: z.boolean().openapi({
          description:
            "Whether the next season has started, so that this one can no longer change.",
        }),
        teams: z
          .array(
            z.object({
              place: z.number().int(),
              champion: z.boolean(),
              team: OwnedTeam,
              wins: z.number().int(),
              losses: z.number().int(),
              ties: z.number().int(),
              pointsFor: z.number(),
            }),
          )
          .openapi({ description: "From first to last. Empty when no week of it has closed." }),
      }),
    ),
    owners: z
      .array(
        z.object({
          owner: z.object({ id: z.string(), name: z.string() }),
          seasons: z.number().int(),
          championships: z.number().int(),
          wins: z.number().int(),
          losses: z.number().int(),
          ties: z.number().int(),
          pointsFor: z.number(),
        }),
      )
      .openapi({ description: "Most titles first, then most games won." }),
    bestWeek: z
      .object({
        season: z.number().int(),
        week: z.string().openapi({ format: "date" }),
        team: OwnedTeam,
        points: z.number(),
      })
      .nullable()
      .openapi({ description: "The most a team has scored in one week." }),
  })
  .openapi("LeagueHistory");

export function registerMatchupRoutes(
  app: OpenAPIHono<AppEnv>,
  { getUser, matchups }: MatchupRouteDeps,
) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/schedule",
      tags: ["matchups"],
      summary: "The season's weeks and who plays whom",
      description:
        "Each week's matchups with both teams' scores: live while the week is open, frozen once it has closed. `weeks` is empty until the commissioner makes the schedule. A playoff round's matchups appear when the week before it closes.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The schedule.", content: json(ScheduleSchema) },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => c.json(await matchups.schedule(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/schedule",
      tags: ["matchups"],
      summary: "Make the schedule",
      description:
        "Commissioner only. Pairs the league's teams for the given number of weeks, as a round robin in a random order that repeats with the sides swapped. With an odd number of teams one has a bye each week. Playoffs, if asked for, follow at a week a round: single elimination, seeded by the final standings, with the top seeds resting in the first round when the field is not a power of two, and a game for third place. Once there is a schedule, teams can no longer join or leave the league.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              firstWeek: z
                .string()
                .refine(isWeek, "A week is named by its Monday, written YYYY-MM-DD.")
                .openapi({
                  format: "date",
                  description: "The Monday of the season's first week: this week's or a later one.",
                  example: "2026-11-30",
                }),
              weeks: z.number().int().min(1).max(MAX_SCHEDULE_WEEKS).openapi({
                description: "How many weeks the regular season lasts.",
                example: 18,
              }),
              playoffTeams: z.number().int().min(0).max(MAX_PLAYOFF_TEAMS).optional().openapi({
                description:
                  "How many teams make the playoffs: 2 or more, up to the size of the league. Left out or 0 for a season without playoffs.",
                example: 4,
              }),
              reseed: z.boolean().optional().openapi({
                description:
                  "Draw each playoff round again, best seed left against worst. Otherwise the bracket is fixed.",
              }),
            })
            .openapi("NewSchedule"),
        ),
      },
      responses: {
        201: { description: "The new schedule.", content: json(ScheduleSchema) },
        400: invalid,
        401: unauthenticated,
        403: errorResponse("You are not the commissioner."),
        404: noLeague,
        409: errorResponse(
          "There is a schedule already, the league has fewer than two teams or fewer than the playoffs need, or the first week is over.",
        ),
      },
    }),
    async (c) =>
      c.json(
        await matchups.createSchedule(
          c.get("user"),
          c.req.valid("param").leagueId,
          c.req.valid("json"),
        ),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/schedule",
      tags: ["matchups"],
      summary: "Discard the schedule",
      description:
        "Commissioner only, and only until the season's first week closes. Lineups are not touched.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        204: { description: "Discarded." },
        401: unauthenticated,
        403: errorResponse("You are not the commissioner."),
        404: noLeague,
        409: errorResponse("There is no schedule, or its first week has closed."),
      },
    }),
    async (c) => {
      await matchups.discardSchedule(c.get("user"), c.req.valid("param").leagueId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/matchups/{matchupId}",
      tags: ["matchups"],
      summary: "One matchup with both lineups",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, matchupId }) },
      responses: {
        200: { description: "The matchup.", content: json(MatchupSchema) },
        400: invalid,
        401: unauthenticated,
        404: errorResponse("No such league or matchup."),
      },
    }),
    async (c) => {
      const { leagueId, matchupId } = c.req.valid("param");
      return c.json(await matchups.matchup(c.get("user"), leagueId, matchupId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/forecast",
      tags: ["matchups"],
      summary: "How the open week is likely to end",
      description:
        "Every team's expected final score and each side's chance of winning its matchup. The rest of the week is played out two thousand times: every game still to come is drawn from what the player's last thirty games were worth under the league's rules, with a chance that he sits it out, and each team locks its games the way a careful manager would, keeping a game or waiting for the player's next one, bench players included. A game in progress goes on from what the player has done in it so far, with the rest of it played like one of his recent games. It is an estimate, and it takes rosters to stay as they are. The numbers change only when something they depend on does.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The forecast.", content: json(ForecastSchema) },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => c.json(await matchups.forecast(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/forecast/record",
      tags: ["matchups"],
      summary: "How the forecast has done",
      description:
        "When a week begins, before a game of it is played, the forecast of every matchup is written down. This holds those against how the weeks ended: how often the side it favored won, the same by how sure it was, and how far the scores ended from the ones forecast. A week whose start nobody was there for (a server that was off) has no forecast written down and is left out, as is the week a schedule is made in.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The record.", content: json(ForecastRecordSchema) },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(await matchups.forecastRecord(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/standings",
      tags: ["matchups"],
      summary: "The standings",
      description:
        "Wins, losses and ties from the regular season weeks that have closed. Equal scores are a tie, which counts as half a win. With no schedule every team is level. The final order seeds the playoffs.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The table.", content: json(StandingsSchema) },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(await matchups.standings(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/history",
      tags: ["matchups"],
      summary: "The league over all of its seasons",
      description:
        "How each season of the league ended, the one being played included as it stands; what each person has done over all of them; and the most a team has scored in a week. A season's places come from its playoffs first (the final, the game for third place, then how far a team got) and its regular season table after that. Any season of the league gives the same answer.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The seasons, newest first.", content: json(HistorySchema) },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => c.json(await matchups.history(c.get("user"), c.req.valid("param").leagueId), 200),
  );
}
