// A league's feed: reading it, and what its members add to it, which is
// posts, comments and reactions. What happens in the league is written into
// it where it happens (see feeditems.ts).
//
// Nothing here changes a roster or a score, so it takes no lock: a comment
// and a trade can go on side by side. A season that is over can still be
// read, and nothing more can be written in it.
import { and, asc, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import type {
  FeedAuthor,
  FeedComment,
  FeedDraftRound,
  FeedItem,
  FeedMatchup,
  FeedMention,
  FeedMove,
  FeedReaction,
  FeedTrade,
  FeedWrapUp,
  LeagueFeed,
} from "../contract.ts";
import type { Db } from "../db/client.ts";
import {
  draftPicks,
  drafts,
  draftTeams,
  fantasyTeams,
  feedComments,
  feedItems,
  feedReactions,
  type leagues,
  lineupLocks,
  matchups,
  players,
  rosterMoves,
  schedules,
  teamWeeks,
  trades,
  users,
} from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";
import { commented, mentioned } from "../notices/notices.ts";
import { LeagueError, requireMember, seasonOver, type Viewer } from "./access.ts";
import { roundsFor } from "./bracket.ts";
import { settle } from "./closing.ts";
import { roundOfPick } from "./draftpicks.ts";
import { mentionsIn } from "./mentions.ts";
import { decided, frozenScores } from "./playoffs.ts";
import { tradeSides } from "./trades.ts";
import { calledOut } from "./wrapup.ts";

type LeagueRow = typeof leagues.$inferSelect;
type ItemRow = typeof feedItems.$inferSelect;

export const MAX_POST_LENGTH = 2000;
export const MAX_COMMENT_LENGTH = 1000;
export const FEED_PAGE = 20;
export const MAX_FEED_PAGE = 50;
/** How many of an item's comments the feed shows; the item on its own has them all. */
export const COMMENTS_SHOWN = 3;
/** An item takes no more comments than this. */
export const MAX_COMMENTS = 500;
/** How many different emoji one item or comment can have on it. */
export const MAX_EMOJI = 20;

/** What everyone may know of a trade's end. An offer nobody accepted never gets here. */
const TRADE_STATES = ["accepted", "completed", "rejected", "vetoed", "void"] as const;

const DAY = 24 * 60 * 60 * 1000;

/** Where a page of the feed ends: the time and id of its last item. */
const CURSOR = /^(\d{1,15})-(\d{1,10})$/;
export const isCursor = (text: string) => CURSOR.test(text);
const cursorOf = (row: ItemRow) => `${row.at.getTime()}-${row.id}`;

const noSuchItem = () => new LeagueError("not_found", "No such item in this league's feed.");
const noSuchComment = () => new LeagueError("not_found", "No such comment in this league's feed.");

/** What a reaction is put on. */
export type ReactionTarget = { itemId: number } | { commentId: number };

export type FeedService = ReturnType<typeof createFeedService>;

export function createFeedService(db: Db, now: () => Date = () => new Date()) {
  /**
   * Tells the pages open on the league that its feed has something new.
   * These writes take no lock, which is what tells them otherwise.
   */
  const changed = (leagueId: number) => leagueChanged(db, leagueId, { feed: true });

  /** The league, for a member who is about to write in its feed. */
  async function forWriting(leagueId: number, viewer: Viewer) {
    const member = await requireMember(db, leagueId, viewer);
    if (member.league.endedAt) throw seasonOver();
    return member;
  }

  /**
   * Tells the members a text names that it does, but not its writer, nor
   * anyone in `told`, who hear of it another way, nor anyone it named
   * already as it stood `before` it was changed.
   */
  async function tellMentioned(
    leagueId: number,
    body: string,
    written: { in: "post" | "comment"; id: number; by: string; at: Date },
    told: readonly string[] = [],
    before = "",
  ) {
    if (!body.includes("@")) return;
    const members = await db
      .select({ id: users.id, name: users.name })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .where(eq(fantasyTeams.leagueId, leagueId));
    const named = new Set(mentionsIn(body, members).map((mention) => mention.id));
    const knew = new Set(mentionsIn(before, members).map((mention) => mention.id));
    for (const userId of named) {
      if (userId === written.by || told.includes(userId) || knew.has(userId)) continue;
      await mentioned(db, { leagueId, userId, in: written.in, id: written.id, at: written.at });
    }
  }

  async function itemRow(leagueId: number, itemId: number): Promise<ItemRow> {
    const [row] = await db
      .select()
      .from(feedItems)
      .where(and(eq(feedItems.id, itemId), eq(feedItems.leagueId, leagueId)));
    if (!row) throw noSuchItem();
    return row;
  }

  /** A comment and the item it is under, if that item is in this league's feed. */
  async function commentRow(leagueId: number, commentId: number) {
    const [row] = await db
      .select({ comment: feedComments, item: feedItems })
      .from(feedComments)
      .innerJoin(feedItems, eq(feedItems.id, feedComments.itemId))
      .where(and(eq(feedComments.id, commentId), eq(feedItems.leagueId, leagueId)));
    if (!row) throw noSuchComment();
    return row;
  }

  /**
   * Feed items as the API gives them, in the order of `rows`. With
   * `commentsShown` each has only its latest comments; without, all of them.
   */
  async function describe(
    league: LeagueRow,
    viewer: Viewer,
    rows: readonly ItemRow[],
    commentsShown?: number,
  ): Promise<FeedItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const live = league.endedAt === null;
    const isCommissioner = league.commissionerId === viewer.id;
    const idsOf = (pick: (row: ItemRow) => number | null) => rows.flatMap((row) => pick(row) ?? []);

    const teams = await db
      .select({ id: fantasyTeams.id, name: fantasyTeams.name, ownerId: fantasyTeams.ownerId })
      .from(fantasyTeams)
      .where(eq(fantasyTeams.leagueId, league.id));
    const teamNamed = (teamId: number) => ({
      id: teamId,
      name: teams.find((team) => team.id === teamId)?.name ?? "",
    });

    // Comments: every id first, which gives the counts, then the ones to show in full.
    const everyComment = await db
      .select({ id: feedComments.id, itemId: feedComments.itemId })
      .from(feedComments)
      .where(inArray(feedComments.itemId, ids))
      .orderBy(asc(feedComments.id));
    const commentIdsOf = (itemId: number) =>
      everyComment.filter((comment) => comment.itemId === itemId).map((comment) => comment.id);
    const shownIds = ids.flatMap((itemId) => {
      const all = commentIdsOf(itemId);
      return commentsShown === undefined ? all : all.slice(-commentsShown);
    });
    const comments =
      shownIds.length === 0
        ? []
        : await db
            .select()
            .from(feedComments)
            .where(inArray(feedComments.id, shownIds))
            .orderBy(asc(feedComments.id));

    const reactions = await db
      .select({
        itemId: feedReactions.itemId,
        commentId: feedReactions.commentId,
        userId: feedReactions.userId,
        emoji: feedReactions.emoji,
      })
      .from(feedReactions)
      .where(inArray(feedReactions.itemId, ids))
      .orderBy(asc(feedReactions.id));

    // The comments that the ones shown answer, which may not be among them.
    const answeredIds = comments.flatMap((comment) => comment.replyToId ?? []);
    const answered =
      answeredIds.length === 0
        ? []
        : await db
            .select({ id: feedComments.id, authorId: feedComments.authorId })
            .from(feedComments)
            .where(inArray(feedComments.id, answeredIds));

    const people = new Set([
      ...rows.flatMap((row) => row.authorId ?? []),
      ...comments.map((comment) => comment.authorId),
      ...answered.map((comment) => comment.authorId),
      ...reactions.map((reaction) => reaction.userId),
      // Every member, since any of them may be named in what was written.
      ...teams.flatMap((team) => team.ownerId ?? []),
    ]);
    const names =
      people.size === 0
        ? []
        : await db
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, [...people]));
    const nameOf = (userId: string) => names.find((user) => user.id === userId)?.name ?? "";
    const author = (userId: string): FeedAuthor => {
      const team = teams.find((candidate) => candidate.ownerId === userId);
      return {
        id: userId,
        name: nameOf(userId),
        team: team ? { id: team.id, name: team.name } : null,
      };
    };
    const members = teams.flatMap((team) =>
      team.ownerId === null ? [] : { id: team.ownerId, name: nameOf(team.ownerId) },
    );
    const mentionsOf = (body: string): FeedMention[] =>
      body.includes("@") ? mentionsIn(body, members) : [];
    const replyTo = (commentId: number | null) => {
      const to = answered.find((comment) => comment.id === commentId);
      return to ? { id: to.id, author: { id: to.authorId, name: nameOf(to.authorId) } } : null;
    };
    const canRemove = (authorId: string | null) =>
      live && (isCommissioner || authorId === viewer.id);
    /** What someone wrote is theirs alone to change, the commissioner's neither. */
    const canEdit = (authorId: string | null) => live && authorId === viewer.id;

    /** The emoji on an item (`commentId` null) or on one of its comments, first used first. */
    const reactionsOn = (itemId: number, commentId: number | null): FeedReaction[] => {
      const byEmoji = new Map<string, FeedReaction>();
      for (const reaction of reactions) {
        if (reaction.itemId !== itemId || reaction.commentId !== commentId) continue;
        const so = byEmoji.get(reaction.emoji) ?? {
          emoji: reaction.emoji,
          count: 0,
          mine: false,
          names: [],
        };
        so.count += 1;
        so.mine ||= reaction.userId === viewer.id;
        so.names.push(nameOf(reaction.userId));
        byEmoji.set(reaction.emoji, so);
      }
      return [...byEmoji.values()];
    };
    const commentsOn = (itemId: number): FeedComment[] =>
      comments
        .filter((comment) => comment.itemId === itemId)
        .map((comment) => ({
          id: comment.id,
          author: author(comment.authorId),
          body: comment.body,
          mentions: mentionsOf(comment.body),
          replyTo: replyTo(comment.replyToId),
          at: comment.createdAt.toISOString(),
          editedAt: comment.editedAt?.toISOString() ?? null,
          reactions: reactionsOn(itemId, comment.id),
          canRemove: canRemove(comment.authorId),
          canEdit: canEdit(comment.authorId),
        }));

    // Moves: the rows that point at an item. A claim's drop shares its item.
    const moveItems = rows.filter((row) => row.kind === "move").map((row) => row.id);
    const moves =
      moveItems.length === 0
        ? []
        : await db
            .select({
              itemId: rosterMoves.feedItemId,
              kind: rosterMoves.kind,
              teamId: rosterMoves.teamId,
              teamName: rosterMoves.teamName,
              bid: rosterMoves.bid,
              byCommissioner: rosterMoves.byCommissioner,
              playerId: players.id,
              playerName: players.fullName,
            })
            .from(rosterMoves)
            .innerJoin(players, eq(players.id, rosterMoves.playerId))
            .where(inArray(rosterMoves.feedItemId, moveItems))
            .orderBy(asc(rosterMoves.id));
    const moveOf = (itemId: number): FeedMove | null => {
      const mine = moves.filter((move) => move.itemId === itemId);
      const drop = mine.find((move) => move.kind === "drop");
      const main = mine.find((move) => move.kind !== "drop") ?? drop;
      if (!main || main.kind === "trade") return null;
      return {
        kind: main.kind,
        team: { id: main.teamId, name: main.teamName },
        player: { id: main.playerId, name: main.playerName },
        dropped: drop && drop !== main ? { id: drop.playerId, name: drop.playerName } : null,
        bid: main.bid,
        byCommissioner: main.byCommissioner,
      };
    };

    const tradeIds = idsOf((row) => row.tradeId);
    const tradeRows =
      tradeIds.length === 0
        ? []
        : await db.select().from(trades).where(inArray(trades.id, tradeIds));
    const sides = tradeRows.length === 0 ? null : await tradeSides(db, league, tradeRows);
    const tradeOf = (tradeId: number): FeedTrade | null => {
      const row = tradeRows.find((trade) => trade.id === tradeId);
      const status = TRADE_STATES.find((state) => state === row?.status);
      if (!row || !sides || !status) return null;
      return {
        id: row.id,
        status,
        from: sides.side(row.id, row.fromTeamId),
        to: sides.side(row.id, row.toTeamId),
        review: row.review,
        reviewEndsAt: row.reviewEndsAt?.toISOString() ?? null,
      };
    };

    // Matchups and wrap-ups: only weeks that have closed are in the feed, so
    // every score is a frozen one.
    const matchupIds = idsOf((row) => row.matchupId);
    const matchupRows =
      matchupIds.length === 0
        ? []
        : await db.select().from(matchups).where(inArray(matchups.id, matchupIds));
    const wrappedUp = rows.flatMap((row) => (row.kind === "wrap_up" ? (row.week ?? []) : []));
    const closed = matchupRows.length > 0 || wrappedUp.length > 0;
    const [schedule] = closed
      ? await db.select().from(schedules).where(eq(schedules.leagueId, league.id))
      : [];
    const scoreOf = closed ? await frozenScores(db, league.id) : null;
    const weekNumber = (week: string, firstWeek: string) =>
      Math.round((Date.parse(week) - Date.parse(firstWeek)) / (7 * DAY)) + 1;
    const matchupOf = (matchupId: number): FeedMatchup | null => {
      const row = matchupRows.find((matchup) => matchup.id === matchupId);
      if (!row || !schedule || !scoreOf) return null;
      const side = (teamId: number, seed: number | null) => ({
        team: teamNamed(teamId),
        score: scoreOf(teamId, row.week).total / 100,
        seed,
      });
      const lead =
        scoreOf(row.homeTeamId, row.week).total - scoreOf(row.awayTeamId, row.week).total;
      return {
        id: row.id,
        kind: row.kind,
        home: side(row.homeTeamId, row.homeSeed),
        away: side(row.awayTeamId, row.awaySeed),
        ...(row.kind === "regular"
          ? { winner: lead > 0 ? "home" : lead < 0 ? "away" : "tie", tiebreak: null }
          : decided(row, scoreOf)),
        week: {
          number: weekNumber(row.week, schedule.firstWeek),
          start: row.week,
          playoff:
            row.round === null
              ? null
              : { round: row.round, rounds: roundsFor(schedule.playoffTeams) },
        },
      };
    };

    const weighed =
      wrappedUp.length === 0
        ? []
        : await db
            .select({
              teamId: teamWeeks.teamId,
              week: teamWeeks.week,
              possible: teamWeeks.possible,
              missedPoints: teamWeeks.missedPoints,
              missedLocked: teamWeeks.missedLocked,
              missedId: players.id,
              missedName: players.fullName,
            })
            .from(teamWeeks)
            .leftJoin(players, eq(players.id, teamWeeks.missedPlayerId))
            .where(and(eq(teamWeeks.leagueId, league.id), inArray(teamWeeks.week, wrappedUp)));
    // The best games anyone had in a lineup in those weeks, the best first.
    const topGames =
      wrappedUp.length === 0
        ? []
        : await db
            .select({
              week: lineupLocks.week,
              teamId: lineupLocks.teamId,
              points: lineupLocks.points,
              playerId: players.id,
              playerName: players.fullName,
            })
            .from(lineupLocks)
            .innerJoin(players, eq(players.id, lineupLocks.playerId))
            .where(
              and(
                eq(lineupLocks.leagueId, league.id),
                inArray(lineupLocks.week, wrappedUp),
                gt(lineupLocks.points, 0),
              ),
            )
            .orderBy(desc(lineupLocks.points), asc(lineupLocks.id));
    const weeksMatchups =
      wrappedUp.length === 0
        ? []
        : await db
            .select()
            .from(matchups)
            .where(and(eq(matchups.leagueId, league.id), inArray(matchups.week, wrappedUp)))
            .orderBy(asc(matchups.id));
    const wrapUpOf = (week: string): FeedWrapUp | null => {
      if (!scoreOf) return null;
      const top = topGames.find((game) => game.week === week);
      // One matchup is not the closest of anything.
      const played = weeksMatchups.filter((row) => row.week === week);
      const margin = (row: (typeof played)[number]) =>
        Math.abs(scoreOf(row.homeTeamId, week).total - scoreOf(row.awayTeamId, week).total);
      const close =
        played.length < 2 ? undefined : [...played].sort((a, b) => margin(a) - margin(b))[0];
      const lead = close
        ? scoreOf(close.homeTeamId, week).total - scoreOf(close.awayTeamId, week).total
        : 0;
      const weeks = weighed
        .filter((row) => row.week === week)
        .map((row) => ({ ...row, id: row.teamId, score: scoreOf(row.teamId, week).total }));
      const named = calledOut(weeks);
      // Nobody stood out, or the teams have gone: there is nothing to say.
      if (named.best === null && named.bestManaged === null) return null;
      const number = schedule ? weekNumber(week, schedule.firstWeek) : 0;
      const rounds = schedule ? roundsFor(schedule.playoffTeams) : 0;
      const round = schedule ? number - schedule.weeks : 0;
      return {
        week: {
          // A week before the season's first has no number.
          number: number >= 1 ? number : null,
          start: week,
          playoff: round >= 1 && round <= rounds ? { round, rounds } : null,
        },
        teams: weeks
          .sort((a, b) => b.score - a.score || a.id - b.id)
          .map((row) => ({
            team: teamNamed(row.id),
            score: row.score / 100,
            possible: row.possible / 100,
            missed:
              row.missedId === null || row.missedName === null || row.missedPoints === null
                ? null
                : {
                    player: { id: row.missedId, name: row.missedName },
                    points: row.missedPoints / 100,
                    locked: row.missedLocked === null ? null : row.missedLocked / 100,
                  },
          })),
        ...named,
        topGame:
          top?.points == null
            ? null
            : {
                player: { id: top.playerId, name: top.playerName },
                team: teamNamed(top.teamId),
                points: top.points / 100,
              },
        closest: close
          ? {
              id: close.id,
              home: {
                team: teamNamed(close.homeTeamId),
                score: scoreOf(close.homeTeamId, week).total / 100,
              },
              away: {
                team: teamNamed(close.awayTeamId),
                score: scoreOf(close.awayTeamId, week).total / 100,
              },
              winner:
                close.kind === "regular"
                  ? lead > 0
                    ? "home"
                    : lead < 0
                      ? "away"
                      : "tie"
                  : decided(close, scoreOf).winner,
            }
          : null,
      };
    };

    const hasRounds = rows.some((row) => row.kind === "draft_round");
    const [draft] = hasRounds
      ? await db.select().from(drafts).where(eq(drafts.leagueId, league.id))
      : [];
    const drafting = hasRounds
      ? await db
          .select({ teamId: draftTeams.teamId })
          .from(draftTeams)
          .where(eq(draftTeams.leagueId, league.id))
      : [];
    const picks = hasRounds
      ? await db
          .select({
            pick: draftPicks.pick,
            teamId: draftPicks.teamId,
            auto: draftPicks.auto,
            playerId: players.id,
            playerName: players.fullName,
          })
          .from(draftPicks)
          .innerJoin(players, eq(players.id, draftPicks.playerId))
          .where(eq(draftPicks.leagueId, league.id))
          .orderBy(asc(draftPicks.pick))
      : [];
    const roundOf = (round: number): FeedDraftRound | null => {
      if (!draft) return null;
      return {
        round,
        rounds: draft.rounds,
        picks: picks
          .filter((pick) => roundOfPick(pick.pick, drafting.length) === round)
          .map((pick) => ({
            pick: pick.pick,
            team: teamNamed(pick.teamId),
            player: { id: pick.playerId, name: pick.playerName },
            auto: pick.auto,
          })),
      };
    };

    // An item whose subject cannot be found says nothing, so it is left out.
    const itemOf = (row: ItemRow): FeedItem | null => {
      const base = {
        id: row.id,
        at: row.at.toISOString(),
        reactions: reactionsOn(row.id, null),
        commentCount: commentIdsOf(row.id).length,
        comments: commentsOn(row.id),
      };
      switch (row.kind) {
        case "post": {
          if (row.authorId === null || row.body === null) return null;
          const post = {
            author: author(row.authorId),
            body: row.body,
            mentions: mentionsOf(row.body),
            editedAt: row.editedAt?.toISOString() ?? null,
            canRemove: canRemove(row.authorId),
            canEdit: canEdit(row.authorId),
          };
          return { ...base, kind: "post", post };
        }
        case "move": {
          const move = moveOf(row.id);
          return move && { ...base, kind: "move", move };
        }
        case "trade": {
          const trade = row.tradeId === null ? null : tradeOf(row.tradeId);
          return trade && { ...base, kind: "trade", trade };
        }
        case "matchup": {
          const matchup = row.matchupId === null ? null : matchupOf(row.matchupId);
          return matchup && { ...base, kind: "matchup", matchup };
        }
        case "draft_round": {
          const draftRound = row.round === null ? null : roundOf(row.round);
          return draftRound && { ...base, kind: "draft_round", draftRound };
        }
        case "wrap_up": {
          const wrapUp = row.week === null ? null : wrapUpOf(row.week);
          return wrapUp && { ...base, kind: "wrap_up", wrapUp };
        }
      }
    };
    return rows.flatMap((row) => itemOf(row) ?? []);
  }

  /** One item with every comment, as the answer to a change made to it. */
  async function whole(league: LeagueRow, viewer: Viewer, itemId: number): Promise<FeedItem> {
    const [item] = await describe(league, viewer, [await itemRow(league.id, itemId)]);
    if (!item) throw noSuchItem();
    return item;
  }

  return {
    /**
     * A page of the league's feed, newest first. `before` is the `nextBefore`
     * of the page that came before it.
     */
    async list(
      viewer: Viewer,
      leagueId: number,
      {
        before,
        limit = FEED_PAGE,
      }: { before?: string | undefined; limit?: number | undefined } = {},
    ): Promise<LeagueFeed> {
      const { league } = await requireMember(db, leagueId, viewer);
      // What was due by now belongs in the feed: a week that closed, a trade
      // whose review ran out, a claim that was settled.
      await settle(db, league, now());
      const [, time, id] = (before && CURSOR.exec(before)) || [];
      const from = time && id ? { at: new Date(Number(time)), id: Number(id) } : null;
      const size = Math.min(Math.max(limit, 1), MAX_FEED_PAGE);
      const rows = await db
        .select()
        .from(feedItems)
        .where(
          and(
            eq(feedItems.leagueId, leagueId),
            from
              ? or(
                  lt(feedItems.at, from.at),
                  and(eq(feedItems.at, from.at), lt(feedItems.id, from.id)),
                )
              : undefined,
          ),
        )
        .orderBy(desc(feedItems.at), desc(feedItems.id))
        .limit(size + 1);
      const page = rows.slice(0, size);
      const last = page.at(-1);
      return {
        items: await describe(league, viewer, page, COMMENTS_SHOWN),
        nextBefore: rows.length > size && last ? cursorOf(last) : null,
        canWrite: league.endedAt === null,
      };
    },

    /** One item of the feed with all of its comments. */
    async item(viewer: Viewer, leagueId: number, itemId: number): Promise<FeedItem> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return whole(league, viewer, itemId);
    },

    /** Writes something for the whole league to read. */
    async post(viewer: Viewer, leagueId: number, body: string): Promise<FeedItem> {
      const { league } = await forWriting(leagueId, viewer);
      const [row] = await db
        .insert(feedItems)
        .values({ leagueId, kind: "post", at: now(), authorId: viewer.id, body })
        .returning();
      if (!row) throw new Error("The post was not written");
      await tellMentioned(leagueId, body, { in: "post", id: row.id, by: viewer.id, at: row.at });
      await changed(leagueId);
      return whole(league, viewer, row.id);
    },

    /**
     * Takes a post away, with everything under it: whoever wrote it can, and
     * the commissioner. What happened in the league cannot be removed.
     */
    async removePost(viewer: Viewer, leagueId: number, itemId: number): Promise<void> {
      const { isCommissioner } = await forWriting(leagueId, viewer);
      const row = await itemRow(leagueId, itemId);
      if (row.kind !== "post") {
        throw new LeagueError("conflict", "Only a post can be removed from the feed.");
      }
      if (row.authorId !== viewer.id && !isCommissioner) {
        throw new LeagueError(
          "forbidden",
          "Only whoever wrote a post, or the commissioner, can remove it.",
        );
      }
      await db.delete(feedItems).where(eq(feedItems.id, itemId));
      await changed(leagueId);
    },

    /**
     * Changes what a post says. Only whoever wrote it can: the commissioner
     * may take someone's words away but not put others in their mouth. It
     * stays where it is in the feed, and says that it was changed.
     */
    async editPost(
      viewer: Viewer,
      leagueId: number,
      itemId: number,
      body: string,
    ): Promise<FeedItem> {
      const { league } = await forWriting(leagueId, viewer);
      const row = await itemRow(leagueId, itemId);
      if (row.kind !== "post") {
        throw new LeagueError("conflict", "Only a post can be changed.");
      }
      if (row.authorId !== viewer.id) {
        throw new LeagueError("forbidden", "Only whoever wrote a post can change it.");
      }
      if (row.body !== body) {
        const at = now();
        await db.update(feedItems).set({ body, editedAt: at }).where(eq(feedItems.id, itemId));
        // Someone the post names only now hears of it; the others did already.
        const post = { in: "post" as const, id: itemId, by: viewer.id, at };
        await tellMentioned(leagueId, body, post, [], row.body ?? "");
        await changed(leagueId);
      }
      return whole(league, viewer, itemId);
    },

    /**
     * Writes a comment under an item. With `replyTo` it answers another
     * comment under the same item, whose writer is told.
     */
    async comment(
      viewer: Viewer,
      leagueId: number,
      itemId: number,
      body: string,
      replyTo?: number,
    ): Promise<FeedItem> {
      const { league } = await forWriting(leagueId, viewer);
      const item = await itemRow(leagueId, itemId);
      const answers = replyTo === undefined ? null : (await commentRow(leagueId, replyTo)).comment;
      if (answers && answers.itemId !== itemId) throw noSuchComment();
      const written = await db.$count(feedComments, eq(feedComments.itemId, itemId));
      if (written >= MAX_COMMENTS) {
        throw new LeagueError(
          "conflict",
          `This already has ${MAX_COMMENTS} comments, the most one item takes.`,
        );
      }
      const at = now();
      const [comment] = await db
        .insert(feedComments)
        .values({
          itemId,
          authorId: viewer.id,
          body,
          replyToId: answers?.id ?? null,
          createdAt: at,
        })
        .returning({ id: feedComments.id });
      if (!comment) throw new Error("The comment was not written");
      // One comment is one email at most: whoever it answers hears that, whoever
      // wrote the post hears of what others say under it, and anyone else it names
      // hears that they were named.
      const told: string[] = [];
      if (answers && answers.authorId !== viewer.id) {
        const to = { leagueId, userId: answers.authorId, commentId: comment.id, at };
        await commented(db, { ...to, reply: true });
        told.push(answers.authorId);
      }
      if (item.authorId !== null && item.authorId !== viewer.id && !told.includes(item.authorId)) {
        await commented(db, { leagueId, userId: item.authorId, commentId: comment.id, at });
        told.push(item.authorId);
      }
      const wrote = { in: "comment" as const, id: comment.id, by: viewer.id, at };
      await tellMentioned(leagueId, body, wrote, told);
      await changed(leagueId);
      return whole(league, viewer, itemId);
    },

    /** Changes what a comment says: only whoever wrote it can. */
    async editComment(
      viewer: Viewer,
      leagueId: number,
      commentId: number,
      body: string,
    ): Promise<FeedItem> {
      const { league } = await forWriting(leagueId, viewer);
      const { comment } = await commentRow(leagueId, commentId);
      if (comment.authorId !== viewer.id) {
        throw new LeagueError("forbidden", "Only whoever wrote a comment can change it.");
      }
      if (comment.body !== body) {
        const at = now();
        await db
          .update(feedComments)
          .set({ body, editedAt: at })
          .where(eq(feedComments.id, commentId));
        const edited = { in: "comment" as const, id: commentId, by: viewer.id, at };
        await tellMentioned(leagueId, body, edited, [], comment.body);
        await changed(leagueId);
      }
      return whole(league, viewer, comment.itemId);
    },

    /** Takes a comment away: whoever wrote it can, and the commissioner. */
    async removeComment(viewer: Viewer, leagueId: number, commentId: number): Promise<FeedItem> {
      const { league, isCommissioner } = await forWriting(leagueId, viewer);
      const { comment } = await commentRow(leagueId, commentId);
      if (comment.authorId !== viewer.id && !isCommissioner) {
        throw new LeagueError(
          "forbidden",
          "Only whoever wrote a comment, or the commissioner, can remove it.",
        );
      }
      await db.delete(feedComments).where(eq(feedComments.id, commentId));
      await changed(leagueId);
      return whole(league, viewer, comment.itemId);
    },

    /**
     * Puts an emoji on an item or a comment, or takes the viewer's own one
     * off again. Doing either twice changes nothing more.
     */
    async react(
      viewer: Viewer,
      leagueId: number,
      target: ReactionTarget,
      emoji: string,
      on: boolean,
    ): Promise<FeedItem> {
      const { league } = await forWriting(leagueId, viewer);
      const commentId = "commentId" in target ? target.commentId : null;
      const itemId =
        "commentId" in target
          ? (await commentRow(leagueId, target.commentId)).comment.itemId
          : (await itemRow(leagueId, target.itemId)).id;
      const there = and(
        eq(feedReactions.itemId, itemId),
        commentId === null
          ? isNull(feedReactions.commentId)
          : eq(feedReactions.commentId, commentId),
      );
      if (on) {
        const used = await db
          .selectDistinct({ emoji: feedReactions.emoji })
          .from(feedReactions)
          .where(there);
        if (used.length >= MAX_EMOJI && !used.some((one) => one.emoji === emoji)) {
          throw new LeagueError(
            "conflict",
            `This already has ${MAX_EMOJI} different reactions. Pick one of those.`,
          );
        }
        await db
          .insert(feedReactions)
          .values({ itemId, commentId, userId: viewer.id, emoji, createdAt: now() })
          .onConflictDoNothing();
      } else {
        await db
          .delete(feedReactions)
          .where(and(there, eq(feedReactions.userId, viewer.id), eq(feedReactions.emoji, emoji)));
      }
      await changed(leagueId);
      return whole(league, viewer, itemId);
    },
  };
}
