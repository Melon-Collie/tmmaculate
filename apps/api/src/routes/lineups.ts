// Lineups: the games that count toward a team's week. The rules live in
// ../leagues/lineups.ts; a `LeagueError` thrown there becomes the matching
// error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { StatLineSchema } from "@tmmaculate/scoring";
import { type AppEnv, errorResponse } from "../http.ts";
import type { LineupService } from "../leagues/lineups.ts";
import { isWeek } from "../leagues/weeks.ts";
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
  teamId,
  unauthenticated,
} from "./shared.ts";

export interface LineupRouteDeps {
  getUser: GetUser;
  lineups: LineupService;
}

export const SlotSchema = z.enum(["G", "F", "C", "UTIL"]).openapi("LineupSlot", {
  description: 'A place in a lineup. "UTIL" takes a player of any position.',
});

export const week = z
  .string()
  .refine(isWeek, "A week is named by its Monday, written YYYY-MM-DD.")
  .optional()
  .openapi({
    param: { name: "week", in: "query" },
    description: "The Monday the week starts on. Defaults to the current week.",
    example: "2026-11-30",
  });

const WeekSchema = z
  .object({
    start: z
      .string()
      .openapi({ format: "date", description: "The Monday. A week is named by it." }),
    end: z.string().openapi({ format: "date", description: "The Sunday." }),
    closesAt: z.string().openapi({
      format: "date-time",
      description: "When nothing more can be locked: noon US Eastern on the Monday after.",
    }),
    closed: z.boolean(),
    previous: z.string().nullable().openapi({
      description: "The week before, or null before the league existed.",
    }),
    next: z.string().nullable().openapi({
      description: "The week after, or null when this is the current week.",
    }),
  })
  .openapi("LineupWeek");

const PlayerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  positions: PositionsSchema,
  nbaTeam: z.string().nullable(),
});

const GameSchema = z
  .object({
    id: z.number().int(),
    day: z.string().openapi({ format: "date", description: "The game day, US Eastern." }),
    startsAt: z.string().openapi({ format: "date-time" }),
    opponent: z.string().openapi({ description: "The other team's abbreviation.", example: "DET" }),
    home: z.boolean().openapi({ description: "Whether the player's team is at home." }),
  })
  .openapi("LineupGame");

/** A lineup's slots in order, each with the game locked into it or null. */
export const FilledSlotsSchema = z
  .array(
    z.object({
      slot: SlotSchema,
      lock: z
        .object({
          player: PlayerSchema,
          game: GameSchema,
          fantasyPoints: z.number(),
          auto: z.boolean().openapi({
            description: "True when the week's close filled the slot, not a person.",
          }),
        })
        .nullable(),
    }),
  )
  .openapi({ description: "Every slot in order, filled or not." });

const TeamLineupSchema = z
  .object({
    team: z.object({
      id: z.number().int(),
      leagueId: z.number().int(),
      name: z.string(),
      owner: z.object({ id: z.string(), name: z.string() }),
    }),
    canEdit: z.boolean().openapi({
      description:
        "Whether you may lock games for this team: it is yours, or you are the commissioner.",
    }),
    week: WeekSchema,
    slots: FilledSlotsSchema,
    total: z.number().openapi({ description: "The fantasy points of the locked games." }),
    candidates: z
      .array(
        z.object({
          player: PlayerSchema.extend({
            injury: z
              .enum([
                "out",
                "doubtful",
                "questionable",
                "probable",
                "day_to_day",
                "suspended",
                "other",
              ])
              .nullable(),
          }),
          state: z.enum(["lockable", "live", "sat", "waiting"]).openapi({
            description:
              '"lockable": his latest game is over and can be locked. "live": his team is playing now. "sat": he did not play in his latest game. "waiting": nothing to lock yet.',
          }),
          game: GameSchema.extend({ fantasyPoints: z.number() }).nullable().openapi({
            description: "The game that can be locked and what it is worth.",
          }),
          inPlay: z
            .object({
              game: GameSchema,
              period: z.number().int().nullable().openapi({
                description:
                  "The period being played, from 1; 5 and up are overtimes. Null when the data source has not said yet that the game has begun.",
              }),
              clock: z.string().nullable().openapi({
                description:
                  'The period\'s clock as the data source words it: "7:42", "Q3 7:42", "Half".',
              }),
              score: z
                .object({ own: z.number().int(), opponent: z.number().int() })
                .nullable()
                .openapi({ description: "His team's points and the other team's." }),
              counts: z.boolean().openapi({
                description:
                  "Whether the game will be the team's to lock. Not when he joined the team after it tipped off.",
              }),
            })
            .nullable()
            .openapi({
              description:
                'His team\'s game while it is being played, whether or not he has been in it. Only when "live".',
            }),
          live: z
            .object({
              game: GameSchema,
              minutes: z.number().nullable().openapi({ description: "The minutes he has played." }),
              stats: StatLineSchema,
              fantasyPoints: z.number().openapi({ description: "What he has in it so far." }),
              projected: z.number().openapi({
                description:
                  "What it is heading for: his line so far, plus the share of the game still to play by the game clock, played like his last thirty games on average.",
              }),
            })
            .nullable()
            .openapi({
              description:
                'The game he is playing in right now, once he has been on the floor. Only when "live".',
            }),
          lockUntil: z.string().nullable().openapi({
            format: "date-time",
            description:
              "When the chance to lock the game ends: his next tip-off or the week's close.",
          }),
          openSlots: z.array(SlotSchema).openapi({ description: "The empty slots he fits." }),
          nextGame: GameSchema.nullable(),
        }),
      )
      .openapi({
        description:
          "The team's players with no game locked this week. Empty once the week has closed.",
      }),
  })
  .openapi("TeamLineup");

const noTeam = errorResponse("No such league or team.");

export function registerLineupRoutes(
  app: OpenAPIHono<AppEnv>,
  { getUser, lineups }: LineupRouteDeps,
) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/lineup",
      tags: ["lineups"],
      summary: "A team's lineup for a week",
      description:
        "The games locked so far and what they are worth, and the players whose latest game could still be locked. One game per slot counts each week. Anyone in the league can read any team's lineup.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, teamId }), query: z.object({ week }) },
      responses: {
        200: { description: "The lineup.", content: json(TeamLineupSchema) },
        400: invalid,
        401: unauthenticated,
        404: noTeam,
      },
    }),
    async (c) => {
      const { leagueId, teamId } = c.req.valid("param");
      return c.json(
        await lineups.lineup(c.get("user"), leagueId, teamId, c.req.valid("query").week),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/lineup/locks",
      tags: ["lineups"],
      summary: "Lock a player's latest game into this week's lineup",
      description:
        "For your own team, or any team if you are the commissioner. The game must be the player's latest, be over, and have been played while he was on the team; his next game must not have started. A lock cannot be undone, and a player can be locked once a week.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(
          z
            .object({
              playerId: z.number().int().positive(),
              gameId: z.number().int().positive().openapi({
                description:
                  "The game you mean to lock, as the lineup showed it. Refused if he has played again since.",
              }),
              slot: SlotSchema,
            })
            .openapi("NewLineupLock"),
        ),
      },
      responses: {
        201: { description: "The lineup with the game locked.", content: json(TeamLineupSchema) },
        400: invalid,
        401: unauthenticated,
        403: errorResponse("The team is not yours and you are not the commissioner."),
        404: errorResponse("No such league, team or player, or the player is not on the team."),
        409: errorResponse(
          "The game can no longer be locked, the player is already in the lineup, or the slot is taken or does not fit him.",
        ),
      },
    }),
    async (c) => {
      const { leagueId, teamId } = c.req.valid("param");
      return c.json(await lineups.lock(c.get("user"), leagueId, teamId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/scores",
      tags: ["lineups"],
      summary: "Every team's total for a week",
      description: "The fantasy points of each team's locked games, best first.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }), query: z.object({ week }) },
      responses: {
        200: {
          description: "The week and the teams.",
          content: json(
            z
              .object({
                week: WeekSchema,
                teams: z.array(
                  z.object({
                    id: z.number().int(),
                    name: z.string(),
                    owner: z.object({ id: z.string(), name: z.string() }),
                    total: z.number(),
                    locked: z.number().int().openapi({ description: "Slots filled." }),
                    slots: z.number().int().openapi({ description: "Slots in the lineup." }),
                  }),
                ),
              })
              .openapi("LeagueScores"),
          ),
        },
        400: invalid,
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(
        await lineups.scores(
          c.get("user"),
          c.req.valid("param").leagueId,
          c.req.valid("query").week,
        ),
        200,
      ),
  );
}
