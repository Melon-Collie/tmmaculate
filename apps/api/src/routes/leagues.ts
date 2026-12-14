// Accounts and leagues: who you are, the leagues you are in, and joining one.
// The rules live in ../leagues/service.ts; a `LeagueError` thrown there is
// turned into the matching error response by the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ScoringRulesSchema } from "@tmmaculate/scoring";
import { type AppEnv, errorResponse } from "../http.ts";
import type { LeagueService } from "../leagues/service.ts";
import {
  body,
  createRequireUser,
  FaabBudget,
  FreeAgentRuleSchema,
  type GetUser,
  invalid,
  json,
  leagueId,
  noLeague,
  signedIn,
  TiebreakerSchema,
  TradeDeadline,
  TradeReviewHours,
  TradeReviewSchema,
  teamId,
  unauthenticated,
  WaiverDays,
  WaiverHour,
  WaiverTypeSchema,
} from "./shared.ts";

export interface LeagueRouteDeps {
  /** The signed-in user for a request's headers, or null. */
  getUser: GetUser;
  leagues: LeagueService;
}

const LeagueName = z.string().trim().min(1).max(60).openapi({ example: "Friday Night Hoops" });
const TeamName = z.string().trim().min(1).max(40).openapi({ example: "Bricklayers" });
const MaxTeams = z.number().int().min(2).max(30).openapi({ example: 10 });
const RosterSize = z.number().int().min(1).max(30).openapi({ example: 13 });
const Keepers = z.number().int().min(0).max(30).openapi({ example: 3 });
const Season = z.number().int().openapi({
  description: "The NBA season by the year it ends in: 2027 is 2026-27.",
  example: 2027,
});
const SlotCount = z.number().int().min(0).max(10);
const LineupSlots = z
  .object({ G: SlotCount, F: SlotCount, C: SlotCount, UTIL: SlotCount })
  .openapi("LineupSlots", {
    description:
      "How many games count toward a team's week, by slot: guards, forwards, centers, and utility slots that take any position.",
    example: { G: 2, F: 2, C: 1, UTIL: 2 },
  });

const inviteCode = z
  .string()
  .min(1)
  .max(64)
  .openapi({ param: { name: "inviteCode", in: "path" }, example: "pZ3kq0Vt8sXw" });

const MeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    emailVerified: z.boolean().openapi({
      description: "Whether they have opened the link sent to that address.",
    }),
  })
  .openapi("Me");

const LeagueSchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    sport: z.enum(["nba"]),
    season: Season,
    endedAt: z.string().nullable().openapi({
      format: "date-time",
      description:
        "When the next season was started from this league, which made it history: nothing in it can change any more. Null for a league in play.",
    }),
    seasons: z.array(z.object({ leagueId: z.number().int(), season: Season })).openapi({
      description:
        "Every season is a league of its own. These are this league's seasons that you have a team in, earliest first, this one included.",
    }),
    keepers: z.number().int().openapi({
      description:
        "How many players a team may keep going into a draft. 0 for a fresh draft every time.",
    }),
    tiebreaker: TiebreakerSchema,
    tradeReview: TradeReviewSchema,
    tradeReviewHours: z.number().int().openapi({
      description: 'How long the league has to vote a trade down, when `tradeReview` is "league".',
    }),
    tradeDeadline: z.string().nullable().openapi({
      description:
        "The last day (US Eastern) a trade can be offered or accepted. Null when there is no deadline.",
      example: "2027-02-11",
    }),
    waivers: WaiverTypeSchema,
    freeAgents: FreeAgentRuleSchema,
    waiverHour: z.number().int().openapi({
      description: "The hour of the day, US Eastern time, at which claims are settled.",
    }),
    waiverDays: z.number().int().openapi({
      description:
        "How many days a dropped player, and everyone a draft leaves over, stays on waivers. He comes off at the first daily run after that.",
    }),
    faabBudget: z.number().int().openapi({
      description: 'What each team has to bid with over the season, when `waivers` is "faab".',
    }),
    maxTeams: z.number().int(),
    rosterSize: z.number().int().openapi({ description: "The most players one team can hold." }),
    lineupSlots: LineupSlots,
    scoringRules: ScoringRulesSchema,
    commissionerId: z.string(),
    inviteCode: z.string().openapi({
      description:
        "Anyone who has this can join while there is room. Share it as /join/{inviteCode}.",
    }),
    createdAt: z.string().openapi({ format: "date-time" }),
    hasSchedule: z.boolean().openapi({
      description: "Once there is a schedule, teams can no longer join or leave.",
    }),
    draftStatus: z.enum(["setup", "active", "paused", "done"]).nullable().openapi({
      description:
        'Where the league\'s draft stands, or null when it has none. Until it is "done", players reach rosters only through it.',
    }),
    teams: z.array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        owner: z.object({ id: z.string(), name: z.string() }),
        playerCount: z.number().int(),
        handoverCode: z.string().nullable().openapi({
          description:
            "The code of the link that hands the team to whoever opens it, while the commissioner has one out. Null otherwise, and always for anyone but the commissioner.",
        }),
      }),
    ),
  })
  .openapi("League");

const LeagueListSchema = z
  .object({
    leagues: z.array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        sport: z.enum(["nba"]),
        season: Season,
        ended: z.boolean().openapi({
          description: "True for a past season: the league has moved on to its next one.",
        }),
        maxTeams: z.number().int(),
        teamCount: z.number().int(),
        commissionerId: z.string(),
        myTeam: z.object({ id: z.number().int(), name: z.string() }),
      }),
    ),
  })
  .openapi("LeagueList");

const InviteSchema = z
  .object({
    leagueId: z.number().int(),
    name: z.string(),
    sport: z.enum(["nba"]),
    maxTeams: z.number().int(),
    teamCount: z.number().int(),
    commissionerName: z.string(),
    isMember: z.boolean().openapi({
      description: "Whether you already have a team in the league. Always false when signed out.",
    }),
  })
  .openapi("Invite");

const HandoverSchema = z
  .object({
    leagueId: z.number().int(),
    leagueName: z.string(),
    team: z.object({ id: z.number().int(), name: z.string() }),
    ownerName: z.string().openapi({ description: "Who has the team now." }),
    isMember: z.boolean().openapi({
      description: "Whether you already have a team in the league. Always false when signed out.",
    }),
  })
  .openapi("Handover");

const handoverCode = z
  .string()
  .min(1)
  .max(64)
  .openapi({ param: { name: "handoverCode", in: "path" }, example: "pZ3kq0Vt8sXw" });
const noHandover = errorResponse("The link has been used, taken back or replaced.");

const notCommissioner = errorResponse("Only the commissioner can do this.");

export function registerLeagueRoutes(
  app: OpenAPIHono<AppEnv>,
  { getUser, leagues }: LeagueRouteDeps,
) {
  app.openAPIRegistry.registerComponent("securitySchemes", "session", {
    type: "apiKey",
    in: "cookie",
    name: "tmmaculate.session_token",
    description:
      "Set by signing in or up through /api/auth. On an https address the cookie is named __Secure-tmmaculate.session_token.",
  });

  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me",
      tags: ["account"],
      summary: "Who is signed in",
      security: signedIn,
      middleware: [requireUser] as const,
      responses: {
        200: { description: "The signed-in user.", content: json(MeSchema) },
        401: unauthenticated,
      },
    }),
    (c) => c.json(c.get("user"), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues",
      tags: ["leagues"],
      summary: "Your leagues",
      security: signedIn,
      middleware: [requireUser] as const,
      responses: {
        200: {
          description: "The leagues you have a team in, newest first.",
          content: json(LeagueListSchema),
        },
        401: unauthenticated,
      },
    }),
    async (c) => c.json({ leagues: await leagues.listFor(c.get("user")) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues",
      tags: ["leagues"],
      summary: "Create a league",
      description: "You become its commissioner and get its first team.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        body: body(
          z
            .object({
              name: LeagueName,
              teamName: TeamName,
              maxTeams: MaxTeams.optional().openapi({ description: "Defaults to 10." }),
              rosterSize: RosterSize.optional().openapi({ description: "Defaults to 13." }),
              keepers: Keepers.optional().openapi({
                description:
                  "How many players a team may keep going into a draft, at most the roster size. Defaults to 0.",
              }),
              tiebreaker: TiebreakerSchema.optional().openapi({
                description: 'Defaults to "points".',
              }),
              tradeReview: TradeReviewSchema.optional().openapi({
                description: 'Defaults to "none".',
              }),
              tradeReviewHours: TradeReviewHours.optional().openapi({
                description: "Defaults to 24.",
              }),
              waivers: WaiverTypeSchema.optional().openapi({
                description: 'Defaults to "rolling".',
              }),
              freeAgents: FreeAgentRuleSchema.optional().openapi({
                description: 'Defaults to "open".',
              }),
              waiverDays: WaiverDays.optional().openapi({ description: "Defaults to 2." }),
              waiverHour: WaiverHour.optional().openapi({
                description: "Defaults to 8, in the morning.",
              }),
              tradeDeadline: TradeDeadline.nullable().optional().openapi({
                description: "Defaults to none.",
              }),
              faabBudget: FaabBudget.optional().openapi({ description: "Defaults to 100." }),
              lineupSlots: LineupSlots.optional().openapi({
                description: "Defaults to 2 guards, 2 forwards, 1 center and 2 utility.",
              }),
              scoringRules: ScoringRulesSchema.optional().openapi({
                description: "Defaults to the standard NBA points rules.",
              }),
            })
            .openapi("NewLeague"),
        ),
      },
      responses: {
        201: { description: "The new league.", content: json(LeagueSchema) },
        400: invalid,
        401: unauthenticated,
        409: errorResponse("The lineup or the keepers do not fit in the roster."),
      },
    }),
    async (c) => c.json(await leagues.create(c.get("user"), c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}",
      tags: ["leagues"],
      summary: "One league and its teams",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The league.", content: json(LeagueSchema) },
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) => c.json(await leagues.get(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/leagues/{leagueId}",
      tags: ["leagues"],
      summary: "Change a league's settings",
      description: "Commissioner only. Send only the settings to change.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              name: LeagueName.optional(),
              maxTeams: MaxTeams.optional(),
              rosterSize: RosterSize.optional(),
              keepers: Keepers.optional(),
              tiebreaker: TiebreakerSchema.optional().openapi({
                description:
                  "The standings follow at once. Playoff seeds that were already made stay as they are.",
              }),
              tradeReview: TradeReviewSchema.optional().openapi({
                description: "A trade already agreed on keeps the review it was accepted under.",
              }),
              tradeReviewHours: TradeReviewHours.optional(),
              tradeDeadline: TradeDeadline.nullable().optional().openapi({
                description:
                  "Null takes it away. A trade two teams agreed on before it still goes through.",
              }),
              waiverHour: WaiverHour.optional().openapi({
                description:
                  "Claims that are waiting are settled at the new hour. A player on waivers comes off at the run he was put there until.",
              }),
              waivers: WaiverTypeSchema.optional().openapi({
                description:
                  'Turning waivers off ("none") ends the claims that are waiting and takes everyone off waivers.',
              }),
              freeAgents: FreeAgentRuleSchema.optional(),
              waiverDays: WaiverDays.optional().openapi({
                description:
                  "A player already on waivers stays for as long as he was put there for.",
              }),
              faabBudget: FaabBudget.optional().openapi({
                description: "What every team has spent so far still counts against it.",
              }),
              lineupSlots: LineupSlots.optional(),
              scoringRules: ScoringRulesSchema.optional(),
            })
            .openapi("LeagueChanges"),
        ),
      },
      responses: {
        200: { description: "The league after the change.", content: json(LeagueSchema) },
        400: invalid,
        401: unauthenticated,
        403: notCommissioner,
        404: noLeague,
        409: errorResponse(
          "The league has more teams, players or locked games than the new settings allow.",
        ),
      },
    }),
    async (c) =>
      c.json(
        await leagues.update(c.get("user"), c.req.valid("param").leagueId, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}",
      tags: ["leagues"],
      summary: "Delete a league",
      description:
        "Commissioner only. Removes this season of the league and every team in it for good; its other seasons stay. Deleting the season in play opens the one before it again.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        204: { description: "The league is gone." },
        401: unauthenticated,
        403: notCommissioner,
        404: noLeague,
      },
    }),
    async (c) => {
      await leagues.remove(c.get("user"), c.req.valid("param").leagueId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/next-season",
      tags: ["leagues"],
      summary: "Start the league's next season",
      description:
        "Commissioner only, once the schedule's last week has closed and with no draft under way. Makes a new league for the next season with the same settings, teams and owners, and this one becomes history that can no longer change. With keepers, every team takes its roster along and is cut down to the players it keeps when the new season's draft starts. Invite links lead to the new season.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        201: { description: "The new season's league.", content: json(LeagueSchema) },
        401: unauthenticated,
        403: notCommissioner,
        404: noLeague,
        409: errorResponse(
          "The season still has weeks to play, a draft is under way, or the next season has already started.",
        ),
      },
    }),
    async (c) =>
      c.json(await leagues.startNextSeason(c.get("user"), c.req.valid("param").leagueId), 201),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/invite-code",
      tags: ["leagues"],
      summary: "Replace the invite code",
      description: "Commissioner only. Every invite link shared before stops working.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        200: { description: "The league, with its new invite code.", content: json(LeagueSchema) },
        401: unauthenticated,
        403: notCommissioner,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(await leagues.resetInviteCode(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}",
      tags: ["leagues"],
      summary: "Rename a team",
      description: "The team's owner or the commissioner.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(z.object({ name: TeamName }).openapi("TeamChanges")),
      },
      responses: {
        200: { description: "The league after the change.", content: json(LeagueSchema) },
        400: invalid,
        401: unauthenticated,
        403: errorResponse("The team is not yours and you are not the commissioner."),
        404: errorResponse("No such league or team."),
        409: errorResponse("Another team in the league has that name."),
      },
    }),
    async (c) => {
      const { leagueId: league, teamId: team } = c.req.valid("param");
      return c.json(
        await leagues.renameTeam(c.get("user"), league, team, c.req.valid("json").name),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}",
      tags: ["leagues"],
      summary: "Leave a league, or remove a team from it",
      description:
        "Your own team to leave; anyone's if you are the commissioner. The commissioner's own team cannot be removed.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, teamId }) },
      responses: {
        204: { description: "The team is gone." },
        401: unauthenticated,
        403: errorResponse("The team is not yours and you are not the commissioner."),
        404: errorResponse("No such league or team."),
        409: errorResponse("The team is the commissioner's."),
      },
    }),
    async (c) => {
      const { leagueId: league, teamId: team } = c.req.valid("param");
      await leagues.removeTeam(c.get("user"), league, team);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/commissioner",
      tags: ["leagues"],
      summary: "Hand the league to another commissioner",
      description:
        "Commissioner only. The new one has to have a team in the league. You keep your team and become a member like any other.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({ userId: z.string().min(1).openapi({ description: "The new commissioner." }) })
            .openapi("NewCommissioner"),
        ),
      },
      responses: {
        200: {
          description: "The league, under its new commissioner.",
          content: json(LeagueSchema),
        },
        400: invalid,
        401: unauthenticated,
        403: notCommissioner,
        404: noLeague,
        409: errorResponse("That person has no team in the league, or the season is over."),
      },
    }),
    async (c) =>
      c.json(
        await leagues.setCommissioner(
          c.get("user"),
          c.req.valid("param").leagueId,
          c.req.valid("json").userId,
        ),
        200,
      ),
  );

  for (const on of [true, false]) {
    app.openapi(
      createRoute({
        method: on ? "post" : "delete",
        path: "/api/v1/leagues/{leagueId}/teams/{teamId}/handover",
        tags: ["leagues"],
        summary: on ? "Put out a link that hands a team over" : "Take a handover link back",
        description: on
          ? "Commissioner only. Whoever opens the link, signed in and with no team in the league, takes the team as it is: players, record and picks. Whoever had it is out of the league. The link works once, and a new one replaces the old. Not for the commissioner's own team."
          : "Commissioner only. The link stops working.",
        security: signedIn,
        middleware: [requireUser] as const,
        request: { params: z.object({ leagueId, teamId }) },
        responses: {
          200: {
            description: "The league. The team's `handoverCode` is the link's code, or null.",
            content: json(LeagueSchema),
          },
          401: unauthenticated,
          403: notCommissioner,
          404: errorResponse("No such league or team."),
          409: errorResponse("The team is the commissioner's own, or the season is over."),
        },
      }),
      async (c) => {
        const { leagueId: league, teamId: team } = c.req.valid("param");
        return c.json(await leagues.offerTeam(c.get("user"), league, team, on), 200);
      },
    );
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/handovers/{handoverCode}",
      tags: ["leagues"],
      summary: "What a handover link leads to",
      description: "Works without signing in, so the link can show the team first.",
      request: { params: z.object({ handoverCode }) },
      responses: {
        200: { description: "The team on offer.", content: json(HandoverSchema) },
        404: noHandover,
      },
    }),
    async (c) => {
      const user = c.get("tokenUser") ?? (await getUser(c.req.raw.headers));
      return c.json(await leagues.previewHandover(user, c.req.valid("param").handoverCode), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/handovers/{handoverCode}/accept",
      tags: ["leagues"],
      summary: "Take over a team",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ handoverCode }) },
      responses: {
        200: { description: "The league, with the team now yours.", content: json(LeagueSchema) },
        401: unauthenticated,
        404: noHandover,
        409: errorResponse("You already have a team in the league."),
      },
    }),
    async (c) =>
      c.json(await leagues.acceptHandover(c.get("user"), c.req.valid("param").handoverCode), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/invites/{inviteCode}",
      tags: ["leagues"],
      summary: "What an invite leads to",
      description: "Works without signing in, so an invite link can show the league first.",
      request: { params: z.object({ inviteCode }) },
      responses: {
        200: { description: "The league the invite is for.", content: json(InviteSchema) },
        404: errorResponse("The invite code is not valid, or has been replaced."),
      },
    }),
    async (c) => {
      const user = c.get("tokenUser") ?? (await getUser(c.req.raw.headers));
      return c.json(await leagues.previewInvite(user, c.req.valid("param").inviteCode), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/invites/{inviteCode}/join",
      tags: ["leagues"],
      summary: "Join a league",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ inviteCode }),
        body: body(z.object({ teamName: TeamName }).openapi("JoinLeague")),
      },
      responses: {
        201: { description: "The league, now with your team in it.", content: json(LeagueSchema) },
        400: invalid,
        401: unauthenticated,
        404: errorResponse("The invite code is not valid, or has been replaced."),
        409: errorResponse("You are already in the league, it is full, or the team name is taken."),
      },
    }),
    async (c) =>
      c.json(
        await leagues.join(
          c.get("user"),
          c.req.valid("param").inviteCode,
          c.req.valid("json").teamName,
        ),
        201,
      ),
  );
}
