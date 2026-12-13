// The league's feed. The rules live in ../leagues/feed.ts; a `LeagueError`
// thrown there becomes the matching error response in the app's error handler.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type AppEnv, errorResponse } from "../http.ts";
import { isEmoji } from "../leagues/emoji.ts";
import {
  COMMENTS_SHOWN,
  FEED_PAGE,
  type FeedService,
  isCursor,
  MAX_COMMENT_LENGTH,
  MAX_COMMENTS,
  MAX_EMOJI,
  MAX_FEED_PAGE,
  MAX_POST_LENGTH,
} from "../leagues/feed.ts";
import { MatchupKindSchema, MatchupSideSchema, playoff, tiebreak, winner } from "./matchups.ts";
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
import { TradeSideSchema } from "./trades.ts";

export interface FeedRouteDeps {
  getUser: GetUser;
  feed: FeedService;
}

const itemId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "itemId", in: "path" }, example: 1 });
const commentId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "commentId", in: "path" }, example: 1 });
const emoji = z
  .string()
  .refine(isEmoji, "Has to be exactly one emoji.")
  .openapi({
    param: { name: "emoji", in: "path" },
    example: "🔥",
    description: "Exactly one emoji, any one. Percent-encoded, as in every path.",
  });

const team = z.object({ id: z.number().int(), name: z.string() });
const player = z.object({ id: z.number().int(), name: z.string() });

const AuthorSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    team: team.nullable().openapi({
      description: "Their team in the league. Null when they no longer have one.",
    }),
  })
  .openapi("FeedAuthor");

const ReactionSchema = z
  .object({
    emoji: z.string(),
    count: z.number().int(),
    mine: z.boolean().openapi({ description: "Whether you are one of them." }),
    names: z.array(z.string()).openapi({
      description: "The people who reacted with it, the first to do so first.",
    }),
  })
  .openapi("FeedReaction");
const reactions = z.array(ReactionSchema).openapi({
  description: "One entry for each emoji, the first one used first.",
});

const canRemove = z.boolean().openapi({
  description: "Whether you may remove it: you wrote it, or you are the commissioner.",
});

const canEdit = z.boolean().openapi({
  description: "Whether you may change what it says: only whoever wrote it may.",
});
const editedAt = z.string().nullable().openapi({
  format: "date-time",
  description: "When its author last changed what it says, if ever.",
});

const mentions = z
  .array(
    z
      .object({
        start: z.number().int(),
        end: z.number().int(),
        id: z.string(),
        name: z.string(),
      })
      .openapi("FeedMention"),
  )
  .openapi({
    description:
      'The members the body names, each written as "@" and their name, in the order they stand in it. `start` and `end` say where in the body, in UTF-16 units, the "@" included.',
  });

const CommentSchema = z
  .object({
    id: z.number().int(),
    author: AuthorSchema,
    body: z.string(),
    mentions,
    replyTo: z
      .object({ id: z.number().int(), author: z.object({ id: z.string(), name: z.string() }) })
      .nullable()
      .openapi({
        description:
          "The comment this one answers, and who wrote that. Null when it answers none, or that one is gone.",
      }),
    at: z.string().openapi({ format: "date-time" }),
    editedAt,
    reactions,
    canRemove,
    canEdit,
  })
  .openapi("FeedComment");

const base = {
  id: z.number().int(),
  at: z.string().openapi({
    format: "date-time",
    description:
      "When it happened, which is what the feed is ordered by. A trade moves up when it ends, and a draft round with every pick.",
  }),
  reactions,
  commentCount: z.number().int().openapi({ description: "How many comments it has in all." }),
  comments: z.array(CommentSchema).openapi({
    description: `Oldest first. In the feed only the latest ${COMMENTS_SHOWN}; the item on its own has them all.`,
  }),
};

const ItemSchema = z
  .discriminatedUnion("kind", [
    z.object({
      ...base,
      kind: z.literal("post"),
      post: z
        .object({ author: AuthorSchema, body: z.string(), mentions, editedAt, canRemove, canEdit })
        .openapi({ description: "Something a member wrote for the whole league." }),
    }),
    z.object({
      ...base,
      kind: z.literal("move"),
      move: z
        .object({
          kind: z.enum(["add", "drop", "claim"]),
          team: z.object({ id: z.number().int().nullable(), name: z.string() }).openapi({
            description:
              "The team, as it was called then. Its id is null once it has left the league.",
          }),
          player,
          dropped: player.nullable().openapi({
            description: "For a claim that named one: the player released to make room.",
          }),
          bid: z.number().int().nullable().openapi({
            description: "For a claim won with a bid: what the team paid.",
          }),
          byCommissioner: z.boolean().openapi({
            description: "True when the commissioner made the move for someone else's team.",
          }),
        })
        .openapi({ description: "A team adding, dropping or claiming a player." }),
    }),
    z.object({
      ...base,
      kind: z.literal("trade"),
      trade: z
        .object({
          id: z.number().int(),
          status: z.enum(["accepted", "completed", "rejected", "vetoed", "void"]).openapi({
            description:
              '"accepted" while it waits for the commissioner or for the league\'s time to vote it down. "void" means it could not be carried out in the end; why is for its two teams only.',
          }),
          from: TradeSideSchema.openapi({ description: "The team that proposed it." }),
          to: TradeSideSchema,
          review: TradeReviewSchema.nullable(),
          reviewEndsAt: z.string().nullable().openapi({
            format: "date-time",
            description:
              "For a trade the league reviews: when it goes through unless it is voted down first.",
          }),
        })
        .openapi({
          description:
            "A trade two teams agreed on. An offer nobody has accepted is not in the feed.",
        }),
    }),
    z.object({
      ...base,
      kind: z.literal("matchup"),
      matchup: z
        .object({
          id: z.number().int(),
          kind: MatchupKindSchema,
          home: MatchupSideSchema,
          away: MatchupSideSchema,
          winner,
          tiebreak,
          week: z.object({
            number: z.number().int().openapi({ description: "1 for the season's first week." }),
            start: z.string().openapi({ format: "date", description: "The Monday." }),
            playoff,
          }),
        })
        .openapi({
          description:
            "The result of a matchup whose week has closed. The winner of a playoff matchup in the last round is the champion.",
        }),
    }),
    z.object({
      ...base,
      kind: z.literal("draft_round"),
      draftRound: z
        .object({
          round: z.number().int(),
          rounds: z.number().int().openapi({ description: "How many rounds the draft has." }),
          picks: z.array(
            z.object({
              pick: z.number().int().openapi({
                description: "Counted through the whole draft, from 1.",
              }),
              team,
              player,
              auto: z.boolean().openapi({
                description: "Made for the team: its time ran out, or it has auto-pick on.",
              }),
            }),
          ),
        })
        .openapi({ description: "A round of the draft, as far as it has been picked." }),
    }),
    z.object({
      ...base,
      kind: z.literal("wrap_up"),
      wrapUp: z
        .object({
          week: z.object({
            number: z.number().int().nullable().openapi({
              description: "1 for the season's first week. Null in a league with no schedule.",
            }),
            start: z.string().openapi({ format: "date", description: "The Monday." }),
            playoff,
          }),
          teams: z
            .array(
              z.object({
                team,
                score: z.number().openapi({ description: "What its lineup scored." }),
                possible: z.number().openapi({
                  description:
                    "The most it could have scored: the best lineup there was among the games its players had that week, picked with the week already over.",
                }),
                missed: z
                  .object({
                    player,
                    points: z.number().openapi({ description: "His best game of the week." }),
                    locked: z.number().nullable().openapi({
                      description: "The game of his the team did lock. Null when it locked none.",
                    }),
                  })
                  .nullable()
                  .openapi({
                    description:
                      "The player in that best lineup the team got the least of what he had. Null when its lineup was the best there was.",
                  }),
              }),
            )
            .openapi({ description: "Every team, the highest score first." }),
          best: z.number().int().nullable().openapi({
            description: "The team with the highest score of the week, by its id in `teams`.",
          }),
          worst: z.number().int().nullable().openapi({
            description: "The team with the lowest score.",
          }),
          bestManaged: z.number().int().nullable().openapi({
            description:
              "The team that left the fewest of its possible points unused. A team that could have scored nothing is not counted.",
          }),
          worstManaged: z.number().int().nullable().openapi({
            description: "The team that left the most of them unused.",
          }),
          topGame: z
            .object({
              player,
              team: team.openapi({ description: "The team that had it in its lineup." }),
              points: z.number(),
            })
            .nullable()
            .openapi({
              description:
                "The best game anyone had in a lineup that week. Null when no lineup had one worth anything.",
            }),
          closest: z
            .object({
              id: z.number().int(),
              home: z.object({ team, score: z.number() }),
              away: z.object({ team, score: z.number() }),
              winner: z.enum(["home", "away", "tie"]).openapi({
                description:
                  "A playoff matchup level on points still has a winner, by its tiebreaks.",
              }),
            })
            .nullable()
            .openapi({
              description:
                "The matchup decided by the fewest points. Null in a week with fewer than two.",
            }),
        })
        .openapi({
          description:
            "How a week went for the whole league, written when it closes. Each of the four teams it names is null when there was nobody to tell apart.",
        }),
    }),
  ])
  .openapi("FeedItem", {
    description:
      "One entry in a league's feed: something that happened in it, or something a member wrote. `kind` says which, and which of `post`, `move`, `trade`, `matchup`, `draftRound` and `wrapUp` is there.",
  });

const FeedSchema = z
  .object({
    items: z.array(ItemSchema).openapi({ description: "Newest first." }),
    nextBefore: z.string().nullable().openapi({
      description:
        "What to ask for as `before` to get the items after these. Null when there are no more.",
    }),
    canWrite: z.boolean().openapi({
      description:
        "Whether you can post, comment and react. False once the season is over; its feed stays readable.",
    }),
  })
  .openapi("LeagueFeed");

const text = (most: number) => z.string().trim().min(1).max(most);

const itemBody = {
  description: "The item as it is now, with every comment.",
  content: json(ItemSchema),
};
const noItem = errorResponse("No such league, or no such item in its feed.");
const noComment = errorResponse("No such league, or no such comment in its feed.");
const over = errorResponse("The season is over, so nothing more can be written in its feed.");

export function registerFeedRoutes(app: OpenAPIHono<AppEnv>, { getUser, feed }: FeedRouteDeps) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/feed",
      tags: ["feed"],
      summary: "The league's feed",
      description:
        "What happened in the league and what its members wrote, newest first: adds, drops and claims won; trades from the moment two teams agree; the result of every matchup when its week closes; each round of the draft; and posts. Everyone in the league can comment on any of them and react with any emoji.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        query: z.object({
          before: z
            .string()
            .refine(isCursor, "Has to be the `nextBefore` of an earlier answer.")
            .optional()
            .openapi({ description: "The `nextBefore` of the page before this one." }),
          limit: z.coerce.number().int().min(1).max(MAX_FEED_PAGE).default(FEED_PAGE),
        }),
      },
      responses: {
        200: { description: "A page of the feed.", content: json(FeedSchema) },
        400: invalid,
        401: unauthenticated,
        404: noLeague,
      },
    }),
    async (c) =>
      c.json(
        await feed.list(c.get("user"), c.req.valid("param").leagueId, c.req.valid("query")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/leagues/{leagueId}/feed/items/{itemId}",
      tags: ["feed"],
      summary: "One item of the feed",
      description: "The item with all of its comments.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, itemId }) },
      responses: { 200: itemBody, 401: unauthenticated, 404: noItem },
    }),
    async (c) => {
      const { leagueId, itemId } = c.req.valid("param");
      return c.json(await feed.item(c.get("user"), leagueId, itemId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/feed/posts",
      tags: ["feed"],
      summary: "Write a post",
      description:
        "Something for the whole league to read. It sits in the feed like anything else. '@' and a member's name in it, as in a comment, is a mention: it comes back in `mentions` and that member is told.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId }),
        body: body(z.object({ body: text(MAX_POST_LENGTH) }).openapi("NewPost")),
      },
      responses: {
        201: { description: "The post.", content: json(ItemSchema) },
        400: invalid,
        401: unauthenticated,
        404: noLeague,
        409: over,
      },
    }),
    async (c) =>
      c.json(
        await feed.post(c.get("user"), c.req.valid("param").leagueId, c.req.valid("json").body),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/leagues/{leagueId}/feed/items/{itemId}",
      tags: ["feed"],
      summary: "Change a post",
      description:
        "Only whoever wrote it can, not the commissioner. It stays where it is in the feed, and `editedAt` says that it was changed.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, itemId }),
        body: body(z.object({ body: text(MAX_POST_LENGTH) }).openapi("ChangedPost")),
      },
      responses: {
        200: itemBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("You did not write it."),
        404: noItem,
        409: errorResponse("The item is not a post, or the season is over."),
      },
    }),
    async (c) => {
      const { leagueId, itemId } = c.req.valid("param");
      return c.json(
        await feed.editPost(c.get("user"), leagueId, itemId, c.req.valid("json").body),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/feed/items/{itemId}",
      tags: ["feed"],
      summary: "Remove a post",
      description:
        "Whoever wrote it can, and the commissioner. Its comments and reactions go with it. Only a post can be removed: what happened in the league stays in its feed.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, itemId }) },
      responses: {
        204: { description: "The post is gone." },
        401: unauthenticated,
        403: errorResponse("You did not write it and are not the commissioner."),
        404: noItem,
        409: errorResponse("The item is not a post, or the season is over."),
      },
    }),
    async (c) => {
      const { leagueId, itemId } = c.req.valid("param");
      await feed.removePost(c.get("user"), leagueId, itemId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/leagues/{leagueId}/feed/items/{itemId}/comments",
      tags: ["feed"],
      summary: "Comment on an item",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, itemId }),
        body: body(
          z
            .object({
              body: text(MAX_COMMENT_LENGTH),
              replyTo: z.number().int().positive().optional().openapi({
                description:
                  "A comment under the same item that this one answers. Its writer is told.",
              }),
            })
            .openapi("NewComment"),
        ),
      },
      responses: {
        201: itemBody,
        400: invalid,
        401: unauthenticated,
        404: noItem,
        409: errorResponse(`The item already has ${MAX_COMMENTS} comments, or the season is over.`),
      },
    }),
    async (c) => {
      const { leagueId, itemId } = c.req.valid("param");
      const { body, replyTo } = c.req.valid("json");
      return c.json(await feed.comment(c.get("user"), leagueId, itemId, body, replyTo), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/leagues/{leagueId}/feed/comments/{commentId}",
      tags: ["feed"],
      summary: "Change a comment",
      description: "Only whoever wrote it can, not the commissioner.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: {
        params: z.object({ leagueId, commentId }),
        body: body(z.object({ body: text(MAX_COMMENT_LENGTH) }).openapi("ChangedComment")),
      },
      responses: {
        200: itemBody,
        400: invalid,
        401: unauthenticated,
        403: errorResponse("You did not write it."),
        404: errorResponse("No such comment in this league's feed."),
        409: over,
      },
    }),
    async (c) => {
      const { leagueId, commentId } = c.req.valid("param");
      return c.json(
        await feed.editComment(c.get("user"), leagueId, commentId, c.req.valid("json").body),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/feed/comments/{commentId}",
      tags: ["feed"],
      summary: "Remove a comment",
      description: "Whoever wrote it can, and the commissioner. Its reactions go with it.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, commentId }) },
      responses: {
        200: itemBody,
        401: unauthenticated,
        403: errorResponse("You did not write it and are not the commissioner."),
        404: noComment,
        409: over,
      },
    }),
    async (c) => {
      const { leagueId, commentId } = c.req.valid("param");
      return c.json(await feed.removeComment(c.get("user"), leagueId, commentId), 200);
    },
  );

  const tooMany = errorResponse(
    `It already has ${MAX_EMOJI} different emoji on it and this is not one of them, or the season is over.`,
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/feed/items/{itemId}/reactions/{emoji}",
      tags: ["feed"],
      summary: "React to an item",
      description:
        "Puts your emoji on the item. You can put several different ones on the same item; putting the same one on twice changes nothing.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, itemId, emoji }) },
      responses: { 200: itemBody, 400: invalid, 401: unauthenticated, 404: noItem, 409: tooMany },
    }),
    async (c) => {
      const { leagueId, itemId, emoji } = c.req.valid("param");
      return c.json(await feed.react(c.get("user"), leagueId, { itemId }, emoji, true), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/feed/items/{itemId}/reactions/{emoji}",
      tags: ["feed"],
      summary: "Take a reaction off an item",
      description: "Takes your own emoji off again. It is no error if it was not there.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, itemId, emoji }) },
      responses: { 200: itemBody, 400: invalid, 401: unauthenticated, 404: noItem, 409: over },
    }),
    async (c) => {
      const { leagueId, itemId, emoji } = c.req.valid("param");
      return c.json(await feed.react(c.get("user"), leagueId, { itemId }, emoji, false), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/leagues/{leagueId}/feed/comments/{commentId}/reactions/{emoji}",
      tags: ["feed"],
      summary: "React to a comment",
      description: "As for an item. The answer is the item the comment is under.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, commentId, emoji }) },
      responses: {
        200: itemBody,
        400: invalid,
        401: unauthenticated,
        404: noComment,
        409: tooMany,
      },
    }),
    async (c) => {
      const { leagueId, commentId, emoji } = c.req.valid("param");
      return c.json(await feed.react(c.get("user"), leagueId, { commentId }, emoji, true), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/leagues/{leagueId}/feed/comments/{commentId}/reactions/{emoji}",
      tags: ["feed"],
      summary: "Take a reaction off a comment",
      description: "Takes your own emoji off again. It is no error if it was not there.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { params: z.object({ leagueId, commentId, emoji }) },
      responses: { 200: itemBody, 400: invalid, 401: unauthenticated, 404: noComment, 409: over },
    }),
    async (c) => {
      const { leagueId, commentId, emoji } = c.req.valid("param");
      return c.json(await feed.react(c.get("user"), leagueId, { commentId }, emoji, false), 200);
    },
  );
}
