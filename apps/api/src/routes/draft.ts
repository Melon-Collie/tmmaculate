// The draft: setting it up, running it, picking, and each team's wish list.
// The rules live in ../leagues/draft.ts; a `LeagueError` thrown there becomes
// the matching error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import {
  type DraftService,
  MAX_PICK_SECONDS,
  MAX_QUEUE,
  MIN_PICK_SECONDS,
} from "../leagues/draft.ts";
import { LeaguePlayerSchema, PositionsSchema } from "./rosters.ts";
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

export interface DraftRouteDeps {
  getUser: GetUser;
  draft: DraftService;
}

const StatusSchema = z.enum(["setup", "active", "paused", "done"]).openapi("DraftStatus", {
  description:
    '"setup": the commissioner is still arranging it. "active": a team is on the clock. "paused": the clock is stopped. "done": every pick is made.',
});

const OrderSchema = z.enum(["snake", "linear"]).openapi("DraftOrder", {
  description:
    '"snake" turns around after every round, so whoever picks last in one picks first in the next. "linear" keeps the same order in every round.',
});

const team = z.object({ id: z.number().int(), name: z.string() });
const pick = z.number().int().openapi({ description: "Counted through the whole draft, from 1." });

const TurnSchema = z.object({
  pick,
  round: z.number().int(),
  team,
  from: team.nullable().openapi({
    description: "The team the pick started out with, when it was traded. Null otherwise.",
  }),
});

const DraftSchema = z
  .object({
    status: StatusSchema,
    order: OrderSchema,
    rounds: z.number().int(),
    pickSeconds: z.number().int().openapi({ description: "How long a team has for one pick." }),
    teams: z
      .array(
        z.object({
          team: team.extend({ owner: z.object({ id: z.string(), name: z.string() }) }),
          position: z.number().int().openapi({
            description: "Its place in the first round, from 1.",
          }),
          autopick: z.boolean().openapi({
            description: "Its picks are made for it the moment it is up.",
          }),
          keepers: z
            .array(
              z.object({
                id: z.number().int(),
                name: z.string(),
                positions: PositionsSchema,
                nbaTeam: z.string().nullable(),
              }),
            )
            .openapi({
              description:
                "The players it keeps. Before the draft starts, the ones it has marked so far; a team that has marked none will keep its best, up to the league's limit.",
            }),
          playerCount: z.number().int().openapi({
            description: "How many players it has, keepers and picks together.",
          }),
        }),
      )
      .openapi({ description: "In the order they pick in the first round." }),
    totalPicks: z.number().int().openapi({
      description:
        "How many picks the draft has in all. A team stops picking when its roster is full, so each player it keeps costs it its last pick.",
    }),
    picks: z
      .array(
        TurnSchema.extend({
          player: z.object({
            id: z.number().int(),
            name: z.string(),
            positions: PositionsSchema,
            nbaTeam: z.string().nullable(),
          }),
          auto: z.boolean().openapi({
            description: "Made for the team: its time ran out, or it has auto-pick on.",
          }),
          byCommissioner: z.boolean().openapi({
            description: "Made by the commissioner for someone else's team.",
          }),
          at: z.string().openapi({ format: "date-time" }),
        }),
      )
      .openapi({ description: "The picks made so far, first to latest." }),
    onTheClock: TurnSchema.extend({
      deadline: z.string().nullable().openapi({
        format: "date-time",
        description:
          "When the pick is made automatically. Null while the draft is paused. Nothing happens at that moment on its own: the next request to the league makes the pick as of then.",
      }),
      secondsLeft: z.number().int().openapi({
        description: "Time left for the pick, as of this response.",
      }),
    })
      .nullable()
      .openapi({
        description: "Whose pick it is. Null before the draft starts and after it ends.",
      }),
    upcoming: z.array(TurnSchema).openapi({
      description:
        "Every pick after that one, soonest first. A pick that is neither here nor in `picks` is not made: its team's roster is full by then.",
    }),
    startedAt: z.string().nullable().openapi({ format: "date-time" }),
    finishedAt: z.string().nullable().openapi({ format: "date-time" }),
  })
  .openapi("Draft");

const LeagueDraftSchema = z
  .object({
    draft: DraftSchema.nullable().openapi({ description: "Null when the league has no draft." }),
    canEdit: z.boolean().openapi({
      description: "True for the commissioner, who sets the draft up and runs it.",
    }),
    myTeamId: z.number().int(),
    rosterSize: z.number().int().openapi({
      description: "The most rounds a draft can have: one per roster spot.",
    }),
    keepers: z.number().int().openapi({
      description:
        "How many players a team may keep through the draft. 0 for a draft from empty rosters.",
    }),
    rosteredPlayers: z.number().int().openapi({
      description:
        "Players on rosters now. With no keepers a draft can only be set up over empty rosters; with keepers, each team is cut down to the ones it keeps when the draft starts.",
    }),
  })
  .openapi("LeagueDraft");

const QueueSchema = z
  .object({
    teamId: z.number().int(),
    players: z.array(LeaguePlayerSchema).openapi({ description: "Most wanted first." }),
  })
  .openapi("DraftQueue");

const notCommissioner = errorResponse("You are not the commissioner.");
const noTeam = errorResponse("No such league or team.");

export function registerDraftRoutes(app: OpenAPIHono<AppEnv>, { getUser, draft }: DraftRouteDeps) {
  const requireUser = createRequireUser(getUser);
  const draftBody = { 200: { description: "The draft.", content: json(LeagueDraftSchema) } };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/draft",
      tags: ["draft"],
      summary: "The league's draft",
      description:
        "Its settings, the order, every pick made and who is on the clock. No timer runs on the server: a pick whose time has run out is made by the next request to the league, stamped with its deadline, so poll this while a draft is active.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: { ...draftBody, 401: unauthenticated, 404: noLeague },
    }),
    async (c) => c.json(await draft.get(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/draft",
      tags: ["draft"],
      summary: "Set the draft up, or change its settings",
      description:
        "Commissioner only, until the draft starts. The first call draws a random order. A draft starts from empty rosters, and from here until it ends players can only be drafted, not added or dropped.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({
              rounds: z.number().int().min(1).max(30).optional().openapi({
                description: "At most the league's roster size, which is also the default.",
              }),
              pickSeconds: z
                .number()
                .int()
                .min(MIN_PICK_SECONDS)
                .max(MAX_PICK_SECONDS)
                .optional()
                .openapi({
                  description:
                    "How long a team has for one pick, from 30 seconds to 24 hours. Defaults to 90 seconds.",
                  example: 90,
                }),
              order: OrderSchema.optional(),
              clearRosters: z.boolean().optional().openapi({
                description:
                  "Release every player on a roster first. Without it, a league with no keepers whose rosters are not empty gets 409. A league with keepers leaves its rosters alone until the draft starts, when each team is cut down to the players it keeps.",
              }),
            })
            .openapi("DraftSettings"),
        ),
      },
      responses: {
        ...draftBody,
        400: invalid,
        401: unauthenticated,
        403: notCommissioner,
        404: noLeague,
        409: errorResponse(
          "The draft has started, the rosters are not empty, or there are more rounds than roster spots.",
        ),
      },
    }),
    async (c) =>
      c.json(
        await draft.setup(c.get("user"), c.req.valid("param").leagueId, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/draft",
      tags: ["draft"],
      summary: "Remove the draft",
      description:
        "Commissioner only. A draft that was paused part way is undone and its players are free again. A finished one leaves the rosters it made; only its record goes. An active draft must be paused first.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        ...draftBody,
        401: unauthenticated,
        403: notCommissioner,
        404: errorResponse("No such league, or it has no draft."),
        409: errorResponse("The draft is active."),
      },
    }),
    async (c) => c.json(await draft.remove(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/draft/order",
      tags: ["draft"],
      summary: "Set or redraw the order",
      description:
        'Commissioner only, until the draft starts. Give every team once, in the order they pick in the first round, or leave `teamIds` out to draw a new random order. With `by` set to "last_season" the order is the reverse of how last season ended, the playoffs first and the standings after them: the team that finished last picks first. A team that is new picks after the others.',
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z.object({
            teamIds: z.array(z.number().int().positive()).max(100).optional(),
            by: z.enum(["last_season"]).optional(),
          }),
        ),
      },
      responses: {
        ...draftBody,
        400: invalid,
        401: unauthenticated,
        403: notCommissioner,
        404: errorResponse("No such league, or it has no draft."),
        409: errorResponse(
          "The draft has started, the order does not name every team once, or there is no last season to go by.",
        ),
      },
    }),
    async (c) =>
      c.json(
        await draft.setOrder(
          c.get("user"),
          c.req.valid("param").leagueId,
          c.req.valid("json").teamIds,
          c.req.valid("json").by,
        ),
        200,
      ),
  );

  for (const [action, summary, description, conflict] of [
    [
      "start",
      "Start the draft",
      "Commissioner only. Puts the first team on the clock.",
      "The draft has already started, or the league has fewer than two teams.",
    ],
    [
      "pause",
      "Pause the draft",
      "Commissioner only. Stops the clock and keeps the time the pick had left.",
      "The draft is not active.",
    ],
    [
      "resume",
      "Resume the draft",
      "Commissioner only. Starts the clock again where it stopped.",
      "The draft is not paused.",
    ],
  ] as const) {
    app.openapi(
      createRoute({
        method: "post",
        path: `/api/v1/leagues/{leagueId}/draft/${action}`,
        tags: ["draft"],
        summary,
        description,
        security: signedIn,
        middleware: [requireUser] as const,
        request: { params: z.object({ leagueId }) },
        responses: {
          ...draftBody,
          401: unauthenticated,
          403: notCommissioner,
          404: errorResponse("No such league, or it has no draft."),
          409: errorResponse(conflict),
        },
      }),
      async (c) => c.json(await draft[action](c.get("user"), c.req.valid("param").leagueId), 200),
    );
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/draft/picks",
      tags: ["draft"],
      summary: "Draft a player",
      description:
        "For the team on the clock: its owner picks, or the commissioner for any team. Send the number of the pick you believe is up; if that pick has been made in the meantime (the time ran out, say) you get 409 instead of spending a later one.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(
          z
            .object({ playerId: z.number().int().positive(), pick: z.number().int().positive() })
            .openapi("NewDraftPick"),
        ),
      },
      responses: {
        ...draftBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("It is another team's pick."),
        404: errorResponse("No such league, draft or player."),
        409: errorResponse(
          "The draft is not active, that pick has been made, or the player is taken.",
        ),
      },
    }),
    async (c) =>
      c.json(
        await draft.pick(c.get("user"), c.req.valid("param").leagueId, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/draft/picks/last",
      tags: ["draft"],
      summary: "Take the latest pick back",
      description:
        "Commissioner only, while the draft is paused. The player is free again and that team is up, with its full time and with auto-pick turned off.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId }) },
      responses: {
        ...draftBody,
        401: unauthenticated,
        403: notCommissioner,
        404: errorResponse("No such league, or it has no draft."),
        409: errorResponse("The draft is not paused, or no pick has been made."),
      },
    }),
    async (c) =>
      c.json(await draft.undoLastPick(c.get("user"), c.req.valid("param").leagueId), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/draft/autopick",
      tags: ["draft"],
      summary: "Turn a team's auto-pick on or off",
      description:
        "The team's owner, or the commissioner. With it on, the team's picks are made the moment it is up: the first free player on its queue, or the best one left. A team on the clock that turns it on picks at once.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(z.object({ on: z.boolean() })),
      },
      responses: {
        ...draftBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("The team is not yours and you are not the commissioner."),
        404: errorResponse("No such league, team or draft."),
        409: errorResponse("The draft is over."),
      },
    }),
    async (c) => {
      const { leagueId, teamId } = c.req.valid("param");
      return c.json(
        await draft.setAutopick(c.get("user"), leagueId, teamId, c.req.valid("json").on),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/draft/queue",
      tags: ["draft"],
      summary: "Your draft queue",
      description:
        "The players you want, most wanted first. Private: only the team's owner can read it. A pick made for your team takes the first one who is still free.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, teamId }) },
      responses: {
        200: { description: "The queue.", content: json(QueueSchema) },
        401: unauthenticated,
        403: errorResponse("The team is not yours."),
        404: noTeam,
      },
    }),
    async (c) => {
      const { leagueId, teamId } = c.req.valid("param");
      return c.json(await draft.queue(c.get("user"), leagueId, teamId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/teams/{teamId}/draft/queue",
      tags: ["draft"],
      summary: "Replace your draft queue",
      description:
        "Send every player you want, most wanted first. Players already on a roster are left out, and a player someone drafts leaves every queue.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, teamId }),
        body: body(z.object({ playerIds: z.array(z.number().int().positive()).max(MAX_QUEUE) })),
      },
      responses: {
        200: { description: "The queue as saved.", content: json(QueueSchema) },
        400: invalid,
        401: unauthenticated,
        403: errorResponse("The team is not yours."),
        404: errorResponse("No such league, team, draft or player."),
        409: errorResponse("The draft is over."),
      },
    }),
    async (c) => {
      const { leagueId, teamId } = c.req.valid("param");
      return c.json(
        await draft.setQueue(c.get("user"), leagueId, teamId, c.req.valid("json").playerIds),
        200,
      );
    },
  );
}
