// Trades between two teams of a league: players and draft picks. One team
// proposes, the other accepts, and then, by the league's setting, it happens
// at once, waits for the commissioner, or waits for the league to vote it
// down. Carrying a trade out is in trading.ts.
import { and, asc, desc, eq, inArray, notInArray, or } from "drizzle-orm";
import type {
  LeaguePicks,
  LeagueTrades,
  NewTrade,
  PickRef,
  Trade,
  TradePlayer,
  TradeSide,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  leaguePlayerPositions,
  type leagues,
  teams as nbaTeams,
  players,
  tradeItems,
  trades,
  tradeVetoes,
} from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";
import { tradeNews, tradeOffered } from "../notices/notices.ts";
import {
  LeagueError,
  lockAsCommissioner,
  lockAsMember,
  noSuchTeam,
  requireMember,
  type Viewer,
} from "./access.ts";
import { closeDueWeeksQuietly, settle } from "./closing.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { tradeAgreed } from "./feeditems.ts";
import { toPositions } from "./positions.ts";
import {
  asPick,
  carryOut,
  completeOrVoid,
  endTrade,
  itemsOf,
  OPEN_STATES,
  promisedElsewhere,
  type TradeItem,
  type TradeRow,
  tooMany,
  tradeState,
  vetoesNeeded,
  whyNot,
} from "./trading.ts";

export {
  DEFAULT_REVIEW_HOURS,
  FUTURE_PICK_SEASONS,
  MAX_REVIEW_HOURS,
  MIN_REVIEW_HOURS,
} from "./trading.ts";

import { easternDay } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;
type Locked = Awaited<ReturnType<typeof lockAsMember>>;

/** The most offers one team can have waiting for answers. */
export const MAX_OPEN_OFFERS = 20;
/** The most players or picks one side puts into a trade. */
export const MAX_TRADE_ITEMS = 30;
/** How many trades that have ended a league's list goes back. */
const ENDED_SHOWN = 30;

const PAST_DEADLINE = "The league's trade deadline has passed.";

/**
 * Whether the league's deadline is behind us. Its day counts, to midnight
 * US Eastern. A trade agreed on before then still goes through its review.
 */
const pastDeadline = (league: { tradeDeadline: string | null }, at: Date) =>
  league.tradeDeadline !== null && easternDay(at) > league.tradeDeadline;

const noSuchTrade = () => new LeagueError("not_found", "No such trade.");

const ENDED: Record<Exclude<TradeRow["status"], "proposed">, string> = {
  accepted: "This trade has already been accepted.",
  completed: "This trade has already gone through.",
  declined: "This trade was declined.",
  withdrawn: "This trade was withdrawn.",
  rejected: "The commissioner rejected this trade.",
  vetoed: "The league voted this trade down.",
  void: "This trade can no longer be carried out.",
};

/** Agreed trades are the league's business; an offer is between its two teams. */
const PUBLIC_STATES = ["accepted", "completed", "rejected", "vetoed"] as const;

const unique = <T>(values: readonly T[] | undefined) => [...new Set(values ?? [])];

/**
 * What each team gives in these trades, looked up by trade and team. The
 * league's feed shows agreed trades with it too.
 */
export async function tradeSides(tx: Db | Tx, league: LeagueRow, rows: readonly TradeRow[]) {
  const ids = rows.map((row) => row.id);
  const state = await tradeState(tx, league);
  const items =
    ids.length === 0
      ? []
      : await tx
          .select({
            item: tradeItems,
            name: players.fullName,
            position: positionLabel,
            nbaTeam: nbaTeams.abbreviation,
          })
          .from(tradeItems)
          .leftJoin(players, eq(players.id, tradeItems.playerId))
          .leftJoin(leaguePlayerPositions, ownPositions(league.id))
          .leftJoin(nbaTeams, eq(nbaTeams.id, players.teamId))
          .where(inArray(tradeItems.tradeId, ids))
          .orderBy(asc(tradeItems.id));
  const named = (teamId: number) => ({ id: teamId, name: state.teamName(teamId) });
  const side = (tradeId: number, teamId: number): TradeSide => {
    const mine = items.filter(({ item }) => item.tradeId === tradeId && item.teamId === teamId);
    const people = (kind: "player" | "drop"): TradePlayer[] =>
      mine.flatMap(({ item, name, position, nbaTeam }) =>
        item.kind === kind && item.playerId !== null && name !== null
          ? [{ id: item.playerId, name, positions: toPositions(position), nbaTeam }]
          : [],
      );
    return {
      team: named(teamId),
      players: people("player"),
      picks: mine.flatMap(({ item }) => {
        const pick = asPick(item);
        return pick
          ? [{ season: pick.season, round: pick.round, originalTeam: named(pick.originalTeamId) }]
          : [];
      }),
      drops: people("drop"),
    };
  };
  return { side, teams: state.teams.length };
}

export type TradeService = ReturnType<typeof createTradeService>;

export function createTradeService(db: Db, now: () => Date = () => new Date()) {
  async function views(
    tx: Db | Tx,
    league: LeagueRow,
    rows: readonly TradeRow[],
    myTeamId: number,
    isCommissioner: boolean,
  ): Promise<Trade[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const { side, teams } = await tradeSides(tx, league, rows);
    const vetoes = await tx.select().from(tradeVetoes).where(inArray(tradeVetoes.tradeId, ids));
    return rows.map((row) => {
      const against = vetoes.filter((veto) => veto.tradeId === row.id);
      const inIt = myTeamId === row.fromTeamId || myTeamId === row.toTeamId;
      const live = league.endedAt === null;
      return {
        id: row.id,
        status: row.status,
        from: side(row.id, row.fromTeamId),
        to: side(row.id, row.toTeamId),
        review: row.review,
        proposedAt: row.createdAt.toISOString(),
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        reviewEndsAt: row.reviewEndsAt?.toISOString() ?? null,
        closedAt: row.closedAt?.toISOString() ?? null,
        reason: row.reason,
        counterTo: row.counterTo,
        vetoes:
          row.review === "league"
            ? {
                count: against.length,
                needed: vetoesNeeded(teams),
                mine: against.some((veto) => veto.teamId === myTeamId),
              }
            : null,
        can: {
          accept: live && row.status === "proposed" && myTeamId === row.toTeamId,
          decline: live && row.status === "proposed" && myTeamId === row.toTeamId,
          withdraw: live && row.status === "proposed" && myTeamId === row.fromTeamId,
          decide:
            live && row.status === "accepted" && row.review === "commissioner" && isCommissioner,
          veto: live && row.status === "accepted" && row.review === "league" && !inIt,
        },
      };
    });
  }

  /** The trade, if the viewer's team may see it. */
  async function find(tx: Tx, leagueId: number, tradeId: number, myTeamId: number) {
    const [trade] = await tx
      .select()
      .from(trades)
      .where(and(eq(trades.id, tradeId), eq(trades.leagueId, leagueId)));
    const visible =
      trade !== undefined &&
      (trade.fromTeamId === myTeamId ||
        trade.toTeamId === myTeamId ||
        PUBLIC_STATES.some((status) => status === trade.status));
    if (!trade || !visible) throw noSuchTrade();
    return trade;
  }

  /**
   * Runs a change to a trade under the league's lock, with everything that
   * was due before it already done, and answers with the trade as it is after.
   */
  function change(
    viewer: Viewer,
    leagueId: number,
    who: "commissioner" | "member",
    work: (tx: Tx, locked: Locked & { myTeamId: number }, at: Date) => Promise<number>,
  ): Promise<Trade> {
    return db.transaction(async (tx) => {
      const locked =
        who === "commissioner"
          ? await lockAsCommissioner(tx, leagueId, viewer)
          : await lockAsMember(tx, leagueId, viewer, { quietly: true });
      const at = now();
      await closeDueWeeksQuietly(tx, locked.league, at);
      const myTeamId = locked.teams.find((team) => team.ownerId === viewer.id)?.id ?? 0;
      const tradeId = await work(tx, { ...locked, myTeamId }, at);
      const [row] = await tx.select().from(trades).where(eq(trades.id, tradeId));
      // An offer is its two teams' own business until both have agreed.
      if (row) {
        await leagueChanged(
          tx,
          leagueId,
          row.acceptedAt ? {} : { teams: [row.fromTeamId, row.toTeamId] },
        );
      }
      const [view] = await views(
        tx,
        locked.league,
        row ? [row] : [],
        myTeamId,
        locked.isCommissioner,
      );
      if (!view) throw noSuchTrade();
      return view;
    });
  }

  /** One team's players and picks as trade items. */
  function offered(
    teamId: number,
    offer: NewTrade["give"],
    kind: "player" | "drop" = "player",
  ): TradeItem[] {
    const blank = { teamId, playerId: null, season: null, round: null, originalTeamId: null };
    const picks = new Map<string, PickRef>(
      (offer.picks ?? []).map((pick) => [
        `${pick.season}:${pick.round}:${pick.originalTeamId}`,
        pick,
      ]),
    );
    return [
      ...unique(offer.playerIds).map((playerId) => ({ ...blank, kind, playerId })),
      ...[...picks.values()].map((pick) => ({
        ...blank,
        kind: "pick" as const,
        season: pick.season,
        round: pick.round,
        originalTeamId: pick.originalTeamId,
      })),
    ];
  }

  /** A player a team gives away cannot also be one it drops. */
  function requireDropsApart(items: readonly TradeItem[]) {
    const traded = new Set(
      items.filter((item) => item.kind === "player").map((item) => item.playerId),
    );
    if (items.some((item) => item.kind === "drop" && traded.has(item.playerId))) {
      throw new LeagueError("conflict", "A player cannot be both traded and dropped.");
    }
  }

  return {
    /**
     * The league's trades as the viewer may see them: the offers their own
     * team made or got, and every trade two teams agreed on.
     */
    async list(viewer: Viewer, leagueId: number): Promise<LeagueTrades> {
      const { league, myTeamId, isCommissioner } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const mineOrPublic = and(
        eq(trades.leagueId, leagueId),
        or(
          eq(trades.fromTeamId, myTeamId),
          eq(trades.toTeamId, myTeamId),
          inArray(trades.status, PUBLIC_STATES),
        ),
      );
      const open = await db
        .select()
        .from(trades)
        .where(and(mineOrPublic, inArray(trades.status, OPEN_STATES)))
        .orderBy(desc(trades.id));
      const ended = await db
        .select()
        .from(trades)
        .where(and(mineOrPublic, notInArray(trades.status, [...OPEN_STATES])))
        .orderBy(desc(trades.closedAt), desc(trades.id))
        .limit(ENDED_SHOWN);
      const state = await tradeState(db, league);
      return {
        trades: await views(db, league, [...open, ...ended], myTeamId, isCommissioner),
        myTeamId,
        tradeReview: league.tradeReview,
        tradeReviewHours: league.tradeReviewHours,
        tradeDeadline: league.tradeDeadline,
        closed: league.endedAt
          ? "This season is over."
          : state.drafting
            ? "Trades are closed while the league's draft is under way."
            : pastDeadline(league, now())
              ? PAST_DEADLINE
              : null,
      };
    },

    /** Who owns each draft pick that can be traded now. */
    async picks(viewer: Viewer, leagueId: number): Promise<LeaguePicks> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const state = await tradeState(db, league);
      const named = (teamId: number) => ({ id: teamId, name: state.teamName(teamId) });
      return {
        seasons: (league.endedAt ? [] : state.seasons).map((season) => {
          const rounds = state.roundsOf(season);
          return {
            season,
            rounds,
            picks: Array.from({ length: rounds }, (_, index) => index + 1).flatMap((round) =>
              state.teams.map((team) => ({
                round,
                originalTeam: named(team.id),
                owner: named(state.ownerOf({ season, round, originalTeamId: team.id })),
              })),
            ),
          };
        }),
      };
    },

    /**
     * Offers another team a trade. Only a team's owner trades for it; the
     * commissioner cannot do it for someone else.
     */
    async propose(viewer: Viewer, leagueId: number, input: NewTrade): Promise<Trade> {
      return change(viewer, leagueId, "member", async (tx, { league, teams, myTeamId }, at) => {
        const other = teams.find((team) => team.id === input.toTeamId);
        if (!other) throw noSuchTeam();
        if (other.id === myTeamId) {
          throw new LeagueError("conflict", "A trade needs two teams.");
        }
        const state = await tradeState(tx, league);
        if (state.drafting) {
          throw new LeagueError(
            "conflict",
            "Trades are closed while the league's draft is under way.",
          );
        }
        if (pastDeadline(league, at)) throw new LeagueError("conflict", PAST_DEADLINE);
        if (input.counterTo !== undefined) {
          // The answer to an offer is another offer: theirs is declined
          // here, and stands again if this one is refused below.
          const theirs = await find(tx, leagueId, input.counterTo, myTeamId);
          if (theirs.status !== "proposed") {
            throw new LeagueError("conflict", ENDED[theirs.status]);
          }
          if (theirs.toTeamId !== myTeamId || theirs.fromTeamId !== other.id) {
            throw new LeagueError(
              "conflict",
              "A counter-offer goes to the team that made your team the offer.",
            );
          }
          // The counter-offer is their news; a second email would say less.
          await endTrade(tx, theirs.id, "declined", at, true);
        }

        const give = offered(myTeamId, input.give);
        const get = offered(other.id, input.get);
        if (give.length === 0 || get.length === 0) {
          throw new LeagueError(
            "conflict",
            "Both teams have to give something: a player or a draft pick.",
          );
        }
        if (give.length > MAX_TRADE_ITEMS || get.length > MAX_TRADE_ITEMS) {
          throw new LeagueError(
            "conflict",
            `A team can put at most ${MAX_TRADE_ITEMS} players and picks into one trade.`,
          );
        }
        const items = [
          ...give,
          ...get,
          ...offered(myTeamId, { playerIds: input.dropPlayerIds }, "drop"),
        ];
        requireDropsApart(items);
        const problem = await whyNot(tx, state, items);
        if (problem) throw new LeagueError("conflict", problem);
        // The other team says whom it drops when it accepts.
        const sides = { fromTeamId: myTeamId, toTeamId: other.id };
        const over = tooMany(state, sides, items, [myTeamId]);
        if (over) throw new LeagueError("conflict", over.message);

        const waiting = await tx
          .select({ id: trades.id })
          .from(trades)
          .where(and(eq(trades.fromTeamId, myTeamId), eq(trades.status, "proposed")));
        if (waiting.length >= MAX_OPEN_OFFERS) {
          throw new LeagueError(
            "conflict",
            `Your team has ${waiting.length} offers waiting for an answer. Withdraw one first.`,
          );
        }

        const [trade] = await tx
          .insert(trades)
          .values({
            leagueId,
            fromTeamId: myTeamId,
            toTeamId: other.id,
            proposedBy: viewer.id,
            counterTo: input.counterTo ?? null,
            createdAt: at,
          })
          .returning({ id: trades.id });
        if (!trade) throw new Error("Insert returned no trade");
        await tx.insert(tradeItems).values(items.map((item) => ({ ...item, tradeId: trade.id })));
        await tradeOffered(tx, { leagueId, userId: other.ownerId, tradeId: trade.id, at });
        return trade.id;
      });
    },

    /**
     * The team a trade was offered to agrees to it, naming the players it
     * releases if it needs the room. What happens next is the league's
     * setting: the trade goes through at once, or waits for the commissioner,
     * or waits for the league's time to vote it down.
     */
    async accept(
      viewer: Viewer,
      leagueId: number,
      tradeId: number,
      dropPlayerIds: readonly number[] = [],
    ): Promise<Trade> {
      return change(viewer, leagueId, "member", async (tx, { league, teams, myTeamId }, at) => {
        const trade = await find(tx, leagueId, tradeId, myTeamId);
        if (trade.status !== "proposed") throw new LeagueError("conflict", ENDED[trade.status]);
        if (trade.toTeamId !== myTeamId) {
          throw new LeagueError("forbidden", "Only the team it was offered to can accept a trade.");
        }
        const state = await tradeState(tx, league);
        if (state.drafting) {
          throw new LeagueError(
            "conflict",
            "Trades are closed while the league's draft is under way.",
          );
        }
        if (pastDeadline(league, at)) throw new LeagueError("conflict", PAST_DEADLINE);
        const drops = offered(myTeamId, { playerIds: [...dropPlayerIds] }, "drop");
        const items: TradeItem[] = [...(await itemsOf(tx, tradeId)), ...drops];
        requireDropsApart(items);
        const problem =
          (await whyNot(tx, state, items)) ??
          tooMany(state, trade, items)?.message ??
          (await promisedElsewhere(tx, state, tradeId, items));
        if (problem) throw new LeagueError("conflict", problem);

        if (drops.length > 0) {
          await tx.insert(tradeItems).values(drops.map((item) => ({ ...item, tradeId })));
        }
        // With only the two teams in the league there is nobody to vote.
        const review =
          league.tradeReview === "league" && teams.length <= 2 ? "none" : league.tradeReview;
        const accepted = {
          status: "accepted" as const,
          review,
          acceptedBy: viewer.id,
          acceptedAt: at,
          reviewEndsAt:
            review === "league"
              ? new Date(at.getTime() + league.tradeReviewHours * 60 * 60 * 1000)
              : null,
        };
        await tx.update(trades).set(accepted).where(eq(trades.id, tradeId));
        await tradeAgreed(tx, leagueId, tradeId, at);
        if (review === "none") await carryOut(tx, league, { ...trade, ...accepted }, items, at);
        else {
          const from = teams.find((team) => team.id === trade.fromTeamId);
          if (from) {
            await tradeNews(tx, { leagueId, userId: from.ownerId, tradeId, what: "accepted", at });
          }
        }
        return tradeId;
      });
    },

    /** The team a trade was offered to says no. */
    async decline(viewer: Viewer, leagueId: number, tradeId: number): Promise<Trade> {
      return change(viewer, leagueId, "member", async (tx, { myTeamId }, at) => {
        const trade = await find(tx, leagueId, tradeId, myTeamId);
        if (trade.status !== "proposed") throw new LeagueError("conflict", ENDED[trade.status]);
        if (trade.toTeamId !== myTeamId) {
          throw new LeagueError(
            "forbidden",
            "Only the team it was offered to can decline a trade.",
          );
        }
        await endTrade(tx, tradeId, "declined", at);
        return tradeId;
      });
    },

    /** The team that offered a trade takes it back, while it has no answer. */
    async withdraw(viewer: Viewer, leagueId: number, tradeId: number): Promise<Trade> {
      return change(viewer, leagueId, "member", async (tx, { myTeamId }, at) => {
        const trade = await find(tx, leagueId, tradeId, myTeamId);
        if (trade.status !== "proposed") throw new LeagueError("conflict", ENDED[trade.status]);
        if (trade.fromTeamId !== myTeamId) {
          throw new LeagueError("forbidden", "Only the team that offered a trade can withdraw it.");
        }
        await endTrade(tx, tradeId, "withdrawn", at);
        return tradeId;
      });
    },

    /**
     * Commissioner only, for a trade that waits for them: lets it through,
     * or stops it. A trade that can no longer be carried out when it is let
     * through ends as void.
     */
    async decide(
      viewer: Viewer,
      leagueId: number,
      tradeId: number,
      approve: boolean,
    ): Promise<Trade> {
      return change(viewer, leagueId, "commissioner", async (tx, { league, myTeamId }, at) => {
        const trade = await find(tx, leagueId, tradeId, myTeamId);
        if (trade.status !== "accepted" || trade.review !== "commissioner") {
          throw new LeagueError(
            "conflict",
            trade.status === "proposed" || trade.status === "accepted"
              ? "This trade is not waiting for the commissioner."
              : ENDED[trade.status],
          );
        }
        if (approve) await completeOrVoid(tx, league, trade, at);
        else await endTrade(tx, tradeId, "rejected", at);
        return tradeId;
      });
    },

    /**
     * A team that is not in a trade votes against it, or takes that vote
     * back, while the league reviews it. Enough votes stop the trade.
     */
    async veto(
      viewer: Viewer,
      leagueId: number,
      tradeId: number,
      against: boolean,
    ): Promise<Trade> {
      return change(viewer, leagueId, "member", async (tx, { teams, myTeamId }, at) => {
        const trade = await find(tx, leagueId, tradeId, myTeamId);
        if (trade.status !== "accepted" || trade.review !== "league") {
          throw new LeagueError(
            "conflict",
            trade.status === "proposed" || trade.status === "accepted"
              ? "This trade is not up for a vote."
              : ENDED[trade.status],
          );
        }
        if (trade.fromTeamId === myTeamId || trade.toTeamId === myTeamId) {
          throw new LeagueError("forbidden", "The teams in a trade do not vote on it.");
        }
        const mine = and(eq(tradeVetoes.tradeId, tradeId), eq(tradeVetoes.teamId, myTeamId));
        if (against) {
          await tx
            .insert(tradeVetoes)
            .values({ tradeId, teamId: myTeamId, createdAt: at })
            .onConflictDoNothing();
        } else await tx.delete(tradeVetoes).where(mine);
        const votes = await tx
          .select({ teamId: tradeVetoes.teamId })
          .from(tradeVetoes)
          .where(eq(tradeVetoes.tradeId, tradeId));
        if (votes.length >= vetoesNeeded(teams.length)) await endTrade(tx, tradeId, "vetoed", at);
        return tradeId;
      });
    },
  };
}
