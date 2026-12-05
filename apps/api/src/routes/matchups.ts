// Matchups: the season's schedule, one week's head-to-head, and the
// standings. The rules live in ../leagues/matchups.ts; a `LeagueError` thrown
// there becomes the matching error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import { MAX_SCHEDULE_WEEKS, type MatchupService } from "../leagues/matchups.ts";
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

const SideSchema = z.object({
  team: z.object({ id: z.number().int(), name: z.string() }),
  score: z.number().nullable().openapi({
    description: "The team's lineup points for the week. Null until the week begins.",
  }),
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
          matchups: z.array(z.object({ id: z.number().int(), home: SideSchema, away: SideSchema })),
          byes: z
            .array(z.object({ id: z.number().int(), name: z.string() }))
            .openapi({ description: "Teams with no opponent this week." }),
        }),
      )
      .openapi({ description: "Empty until the commissioner makes the schedule." }),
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
  total: z.number(),
  slots: FilledSlotsSchema,
});

const MatchupSchema = z
  .object({
    id: z.number().int(),
    leagueId: z.number().int(),
    number: z.number().int().openapi({ description: "Which week of the season it is, from 1." }),
    week: z.object({
      start: z.string().openapi({ format: "date" }),
      end: z.string().openapi({ format: "date" }),
      closesAt: z.string().openapi({ format: "date-time" }),
    }),
    state: StateSchema,
    home: MatchupLineupSchema,
    away: MatchupLineupSchema,
  })
  .openapi("Matchup");

const StandingsSchema = z
  .object({
    weeksPlayed: z.number().int().openapi({ description: "Scheduled weeks that have closed." }),
    weeks: z.number().int().openapi({ description: "Scheduled weeks in all." }),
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
        }),
      )
      .openapi({
        description: "Best first: by wins with a tie as half a win, then by points scored.",
      }),
  })
  .openapi("LeagueStandings");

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
        "Each week's matchups with both teams' scores: live while the week is open, frozen once it has closed. `weeks` is empty until the commissioner makes the schedule.",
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
        "Commissioner only. Pairs the league's teams for the given number of weeks, as a round robin in a random order that repeats with the sides swapped. With an odd number of teams one has a bye each week. Once there is a schedule, teams can no longer join or leave the league.",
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
              weeks: z.number().int().min(1).max(MAX_SCHEDULE_WEEKS).openapi({ example: 18 }),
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
          "There is a schedule already, the league has fewer than two teams, or the first week is over.",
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
      path: "/api/v1/leagues/{leagueId}/standings",
      tags: ["matchups"],
      summary: "The standings",
      description:
        "Wins, losses and ties from the weeks that have closed. Equal scores are a tie, which counts as half a win. With no schedule every team is level.",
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
}
