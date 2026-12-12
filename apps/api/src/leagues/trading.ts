// What a trade needs to go through, and carrying one out. The service in
// trades.ts decides who may do what; closing.ts calls in here for the trades
// whose review has run out.
//
// Like a draft pick and the close of a week, a trade the league reviews does
// not go through at the moment its review ends. The next request that touches
// the league carries it out, stamped with that moment.
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { PickRef, TradeStatus } from "../contract.ts";
import type { Tx } from "../db/client.ts";
import {
  draftPickOwners,
  fantasyTeams,
  type leagues,
  players,
  rosterMoves,
  rosterPlayers,
  tradeItems,
  trades,
} from "../db/schema.ts";
import { tradeNews } from "../notices/notices.ts";
import { draftOf, keepersOpen } from "./drafting.ts";
import { tradesEnded } from "./feeditems.ts";
import { putOnWaivers } from "./waiverwire.ts";

type LeagueRow = typeof leagues.$inferSelect;
export type TradeRow = typeof trades.$inferSelect;
type TradeItemRow = typeof tradeItems.$inferSelect;
/** One thing in a trade. `teamId` is the team that gives it up. */
export type TradeItem = Omit<TradeItemRow, "id" | "tradeId">;

/** How many seasons after this one a league's picks can be traded for. */
export const FUTURE_PICK_SEASONS = 1;

export const MIN_REVIEW_HOURS = 1;
export const MAX_REVIEW_HOURS = 7 * 24;
export const DEFAULT_REVIEW_HOURS = 24;

/** The states a trade can still go through from. */
export const OPEN_STATES = ["proposed", "accepted"] as const satisfies readonly TradeStatus[];

/**
 * How many teams have to vote against a trade to stop it: half of the teams
 * that are not in it, rounded up.
 */
export const vetoesNeeded = (teams: number) => Math.max(1, Math.ceil((teams - 2) / 2));

/** "2026-27" for 2027: a season as people write it. */
export const seasonLabel = (season: number) =>
  `${season - 1}-${String(season % 100).padStart(2, "0")}`;

/** Everything about a league that decides whether a trade can be carried out. */
export async function tradeState(tx: Pick<Tx, "select">, league: LeagueRow) {
  const draft = await draftOf(tx, league.id);
  const teams = await tx
    .select({ id: fantasyTeams.id, name: fantasyTeams.name, ownerId: fantasyTeams.ownerId })
    .from(fantasyTeams)
    .where(eq(fantasyTeams.leagueId, league.id))
    .orderBy(asc(fantasyTeams.id));
  const roster = await tx
    .select({ teamId: rosterPlayers.teamId, playerId: rosterPlayers.playerId })
    .from(rosterPlayers)
    .where(eq(rosterPlayers.leagueId, league.id));
  const owned = await tx
    .select()
    .from(draftPickOwners)
    .where(eq(draftPickOwners.leagueId, league.id));

  // This season's draft can be traded for until it starts; later ones always.
  const seasons = [
    ...(keepersOpen(draft) ? [league.season] : []),
    ...Array.from({ length: FUTURE_PICK_SEASONS }, (_, index) => league.season + index + 1),
  ];
  return {
    league,
    draft,
    teams,
    /** A draft that is under way has the rosters to itself. */
    drafting: draft?.status === "active" || draft?.status === "paused",
    /** The seasons whose draft picks can be traded now. */
    seasons,
    /** How many rounds a season's draft has, as far as is known. */
    roundsOf: (season: number) =>
      season === league.season && draft ? draft.rounds : league.rosterSize,
    holderOf: new Map(roster.map((row) => [row.playerId, row.teamId])),
    countOf: (teamId: number) => roster.filter((row) => row.teamId === teamId).length,
    ownerOf: (pick: PickRef) =>
      owned.find(
        (row) =>
          row.season === pick.season &&
          row.round === pick.round &&
          row.originalTeamId === pick.originalTeamId,
      )?.ownerTeamId ?? pick.originalTeamId,
    teamName: (teamId: number) => teams.find((team) => team.id === teamId)?.name ?? "A team",
  };
}

export type TradeState = Awaited<ReturnType<typeof tradeState>>;

async function playerName(tx: Pick<Tx, "select">, playerId: number): Promise<string> {
  const [player] = await tx
    .select({ name: players.fullName })
    .from(players)
    .where(eq(players.id, playerId));
  return player?.name ?? "A player";
}

/** A pick as a sentence names it: "the 2026-27 round 3 pick that was Team X's". */
export function pickName(state: TradeState, pick: PickRef, holderId: number): string {
  const whose =
    pick.originalTeamId === holderId ? "" : ` that was ${state.teamName(pick.originalTeamId)}'s`;
  return `the ${seasonLabel(pick.season)} round ${pick.round} pick${whose}`;
}

export const asPick = (item: TradeItem): PickRef | null =>
  item.kind === "pick" &&
  item.season !== null &&
  item.round !== null &&
  item.originalTeamId !== null
    ? { season: item.season, round: item.round, originalTeamId: item.originalTeamId }
    : null;

/**
 * Why a trade cannot be carried out as things stand, in words for the two
 * teams, or null when it can. This is about what the teams have: a player
 * who has left, a pick that has moved on, a draft that has started.
 */
export async function whyNot(
  tx: Pick<Tx, "select">,
  state: TradeState,
  items: readonly TradeItem[],
): Promise<string | null> {
  if (state.drafting) return "The league's draft is under way.";
  for (const item of items) {
    const pick = asPick(item);
    if (pick) {
      if (!state.teams.some((team) => team.id === pick.originalTeamId)) {
        return "A team whose pick was in it has left the league.";
      }
      if (!state.seasons.includes(pick.season)) {
        return pick.season > state.league.season
          ? `Picks can be traded as far ahead as the ${seasonLabel(state.league.season + FUTURE_PICK_SEASONS)} draft, and no further.`
          : `The ${seasonLabel(pick.season)} draft has started, so its picks can no longer be traded.`;
      }
      if (pick.round < 1 || pick.round > state.roundsOf(pick.season)) {
        return `The ${seasonLabel(pick.season)} draft has no round ${pick.round}.`;
      }
      if (state.ownerOf(pick) !== item.teamId) {
        return `${state.teamName(item.teamId)} does not have ${pickName(state, pick, item.teamId)}.`;
      }
    } else if (item.playerId !== null && state.holderOf.get(item.playerId) !== item.teamId) {
      const name = await playerName(tx, item.playerId);
      return `${name} is not on ${state.teamName(item.teamId)}.`;
    }
  }
  return null;
}

/** How many players a team would have after the trade. */
export function sizeAfter(
  state: TradeState,
  trade: Pick<TradeRow, "fromTeamId" | "toTeamId">,
  items: readonly TradeItem[],
  teamId: number,
): number {
  const leaving = items.filter((item) => item.kind !== "pick" && item.teamId === teamId).length;
  const other = teamId === trade.fromTeamId ? trade.toTeamId : trade.fromTeamId;
  const arriving = items.filter((item) => item.kind === "player" && item.teamId === other).length;
  return state.countOf(teamId) - leaving + arriving;
}

/** Why the trade would leave a team with more players than the league allows, or null. */
export function tooMany(
  state: TradeState,
  trade: Pick<TradeRow, "fromTeamId" | "toTeamId">,
  items: readonly TradeItem[],
  teamIds: readonly number[] = [trade.fromTeamId, trade.toTeamId],
): { teamId: number; message: string } | null {
  for (const teamId of teamIds) {
    const size = sizeAfter(state, trade, items, teamId);
    const over = size - state.league.rosterSize;
    if (over > 0) {
      return {
        teamId,
        message: `${state.teamName(teamId)} would have ${size} players and the league allows ${state.league.rosterSize}. It has to drop ${over} more.`,
      };
    }
  }
  return null;
}

export const itemsOf = (tx: Pick<Tx, "select">, tradeId: number) =>
  tx.select().from(tradeItems).where(eq(tradeItems.tradeId, tradeId)).orderBy(asc(tradeItems.id));

/**
 * Ends a trade and sends word of it. An offer that is declined is news for
 * the team that made it; one that is withdrawn, or void before anyone agreed
 * to it, is news for nobody. A trade both teams agreed on is news for both
 * when it ends, unless it went through the moment it was accepted: then
 * whoever accepted it knows. `quietly` is for an offer declined by a
 * counter-offer, which is news enough.
 */
async function close(
  tx: Tx,
  tradeId: number,
  status: Exclude<TradeStatus, "proposed" | "accepted">,
  at: Date,
  reason: string | null = null,
  quietly = false,
) {
  const [before] = await tx.select().from(trades).where(eq(trades.id, tradeId));
  await tx.update(trades).set({ status, closedAt: at, reason }).where(eq(trades.id, tradeId));
  await tradesEnded(tx, [tradeId], at);
  if (!before || quietly || status === "withdrawn") return;
  await tellOfTrades(tx, [before], status, at);
}

/** Tells the owners of these trades' teams what became of them, as `close` describes. */
async function tellOfTrades(
  tx: Tx,
  ended: readonly TradeRow[],
  what: Exclude<TradeStatus, "proposed" | "accepted" | "withdrawn">,
  at: Date,
): Promise<void> {
  if (ended.length === 0) return;
  const owners = await tx
    .select({ id: fantasyTeams.id, ownerId: fantasyTeams.ownerId })
    .from(fantasyTeams)
    .where(
      inArray(
        fantasyTeams.id,
        ended.flatMap((trade) => [trade.fromTeamId, trade.toTeamId]),
      ),
    );
  const ownerOf = new Map(owners.map((team) => [team.id, team.ownerId]));
  for (const trade of ended) {
    const agreed = trade.status === "accepted";
    const atOnce = what === "completed" && trade.review === "none";
    const teams =
      what === "declined" || atOnce
        ? [trade.fromTeamId]
        : agreed
          ? [trade.fromTeamId, trade.toTeamId]
          : [];
    for (const teamId of teams) {
      const userId = ownerOf.get(teamId);
      if (userId === undefined) continue;
      await tradeNews(tx, { leagueId: trade.leagueId, userId, tradeId: trade.id, what, at });
    }
  }
}

/** Ends a trade that can no longer be carried out, saying why. */
export const voidTrade = (tx: Tx, tradeId: number, reason: string, at: Date) =>
  close(tx, tradeId, "void", at, reason);

export const endTrade = (
  tx: Tx,
  tradeId: number,
  status: "declined" | "withdrawn" | "rejected" | "vetoed",
  at: Date,
  quietly = false,
) => close(tx, tradeId, status, at, null, quietly);

/** Ends every trade of the league that has not gone through. */
export async function voidOpenTrades(
  tx: Tx,
  leagueId: number,
  reason: string,
  at: Date,
): Promise<void> {
  const open = await tx
    .select()
    .from(trades)
    .where(and(eq(trades.leagueId, leagueId), inArray(trades.status, OPEN_STATES)));
  const ended = await tx
    .update(trades)
    .set({ status: "void", closedAt: at, reason })
    .where(and(eq(trades.leagueId, leagueId), inArray(trades.status, OPEN_STATES)))
    .returning({ id: trades.id });
  await tradesEnded(
    tx,
    ended.map((trade) => trade.id),
    at,
  );
  await tellOfTrades(tx, open, "void", at);
}

/**
 * Ends the open trades that involve a pick that started out as this team's.
 * For a team about to leave: its own trades go with it, but these would
 * otherwise go on without the pick.
 */
export async function voidTradesOfPicksFrom(tx: Tx, teamId: number, at: Date): Promise<void> {
  const naming = tx
    .select({ tradeId: tradeItems.tradeId })
    .from(tradeItems)
    .where(eq(tradeItems.originalTeamId, teamId));
  const ended = await tx
    .update(trades)
    .set({
      status: "void",
      closedAt: at,
      reason: "A team whose pick was in it has left the league.",
    })
    .where(and(inArray(trades.status, OPEN_STATES), inArray(trades.id, naming)))
    .returning({ id: trades.id });
  await tradesEnded(
    tx,
    ended.map((trade) => trade.id),
    at,
  );
}

/**
 * Ends the league's open trades that can no longer be carried out, after
 * something changed what its teams have. The caller must hold the league's
 * row lock.
 */
export async function voidBrokenTrades(tx: Tx, league: LeagueRow, at: Date): Promise<void> {
  const open = await tx
    .select({ id: trades.id })
    .from(trades)
    .where(and(eq(trades.leagueId, league.id), inArray(trades.status, OPEN_STATES)));
  if (open.length === 0) return;
  const state = await tradeState(tx, league);
  // A draft under way stops trades for a while; it does not end them.
  const unless = { ...state, drafting: false };
  for (const trade of open) {
    const reason = await whyNot(tx, unless, await itemsOf(tx, trade.id));
    if (reason) await voidTrade(tx, trade.id, reason, at);
  }
}

/**
 * Carries a trade out as of `at`: the players change teams, the picks change
 * owners, and the players each side said it would drop are released. The
 * caller has checked that it can be done and holds the league's row lock.
 */
export async function carryOut(
  tx: Tx,
  league: LeagueRow,
  trade: TradeRow,
  items: readonly TradeItem[],
  at: Date,
): Promise<void> {
  const state = await tradeState(tx, league);
  const otherOf = (teamId: number) =>
    teamId === trade.fromTeamId ? trade.toTeamId : trade.fromTeamId;
  // Whoever agreed for a team is on record as having made its moves.
  const actorOf = (teamId: number) =>
    teamId === trade.fromTeamId ? trade.proposedBy : (trade.acceptedBy ?? trade.proposedBy);

  for (const item of items) {
    const pick = asPick(item);
    if (pick) {
      const to = otherOf(item.teamId);
      const where = and(
        eq(draftPickOwners.leagueId, league.id),
        eq(draftPickOwners.season, pick.season),
        eq(draftPickOwners.round, pick.round),
        eq(draftPickOwners.originalTeamId, pick.originalTeamId),
      );
      // A pick that comes home needs no row: with none it is its own team's.
      if (to === pick.originalTeamId) await tx.delete(draftPickOwners).where(where);
      else {
        await tx
          .insert(draftPickOwners)
          .values({ leagueId: league.id, ...pick, ownerTeamId: to })
          .onConflictDoUpdate({
            target: [
              draftPickOwners.leagueId,
              draftPickOwners.season,
              draftPickOwners.round,
              draftPickOwners.originalTeamId,
            ],
            set: { ownerTeamId: to },
          });
      }
      continue;
    }
    if (item.playerId === null) continue;
    const mine = and(
      eq(rosterPlayers.leagueId, league.id),
      eq(rosterPlayers.playerId, item.playerId),
    );
    const move = {
      leagueId: league.id,
      playerId: item.playerId,
      actorId: actorOf(item.teamId),
      byCommissioner: false,
      createdAt: at,
    };
    if (item.kind === "drop") {
      await tx.delete(rosterPlayers).where(mine);
      await tx.insert(rosterMoves).values({
        ...move,
        teamId: item.teamId,
        teamName: state.teamName(item.teamId),
        kind: "drop",
      });
      await putOnWaivers(tx, league, [item.playerId], at);
    } else {
      const to = otherOf(item.teamId);
      // He is his new team's from this moment: games before it do not count
      // for it, and it has not chosen to keep him.
      await tx.update(rosterPlayers).set({ teamId: to, acquiredAt: at, keeper: false }).where(mine);
      await tx.insert(rosterMoves).values({
        ...move,
        teamId: to,
        teamName: state.teamName(to),
        fromTeamName: state.teamName(item.teamId),
        kind: "trade",
      });
    }
  }
  await close(tx, trade.id, "completed", at);
  await voidBrokenTrades(tx, league, at);
}

/**
 * Carries a trade out if it still can be, and ends it as void if not. The
 * caller must hold the league's row lock.
 */
export async function completeOrVoid(
  tx: Tx,
  league: LeagueRow,
  trade: TradeRow,
  at: Date,
): Promise<void> {
  const state = await tradeState(tx, league);
  const items = await itemsOf(tx, trade.id);
  const reason = (await whyNot(tx, state, items)) ?? tooMany(state, trade, items)?.message;
  if (reason) await voidTrade(tx, trade.id, reason, at);
  else await carryOut(tx, league, trade, items, at);
}

const due = (leagueId: number, now: Date) =>
  and(
    eq(trades.leagueId, leagueId),
    eq(trades.status, "accepted"),
    eq(trades.review, "league"),
    lte(trades.reviewEndsAt, now),
  );

/** Whether a trade's time for the league to vote it down has run out. */
export async function hasTradesDue(
  tx: Pick<Tx, "select">,
  leagueId: number,
  now: Date,
): Promise<boolean> {
  const [one] = await tx.select({ id: trades.id }).from(trades).where(due(leagueId, now)).limit(1);
  return one !== undefined;
}

/**
 * The trades whose review has run out without the league voting them down,
 * soonest first, and a way to carry them out up to a moment. Closing weeks
 * uses it to keep trades and closes in the order they fell.
 */
export async function tradesDue(tx: Tx, league: LeagueRow, now: Date) {
  const waiting = await tx
    .select()
    .from(trades)
    .where(due(league.id, now))
    .orderBy(asc(trades.reviewEndsAt), asc(trades.id));
  let next = 0;
  return {
    async carryOutUntil(moment: Date): Promise<void> {
      for (; next < waiting.length; next++) {
        const trade = waiting[next];
        if (!trade?.reviewEndsAt || trade.reviewEndsAt > moment) return;
        // An earlier one going through may have ended this one already.
        const [{ status } = { status: null }] = await tx
          .select({ status: trades.status })
          .from(trades)
          .where(eq(trades.id, trade.id));
        if (status === "accepted") await completeOrVoid(tx, league, trade, trade.reviewEndsAt);
      }
    },
  };
}

/**
 * What other trades that are agreed and waiting already promise away: a
 * player or a pick can be in only one of those at a time.
 */
export async function promisedElsewhere(
  tx: Pick<Tx, "select">,
  state: TradeState,
  tradeId: number,
  items: readonly TradeItem[],
): Promise<string | null> {
  const others = await tx
    .select({ item: tradeItems })
    .from(tradeItems)
    .innerJoin(trades, eq(trades.id, tradeItems.tradeId))
    .where(
      and(
        eq(trades.leagueId, state.league.id),
        eq(trades.status, "accepted"),
        sql`${trades.id} <> ${tradeId}`,
      ),
    );
  for (const item of items) {
    const pick = asPick(item);
    for (const { item: other } of others) {
      const otherPick = asPick(other);
      if (pick && otherPick) {
        if (
          pick.season === otherPick.season &&
          pick.round === otherPick.round &&
          pick.originalTeamId === otherPick.originalTeamId
        ) {
          return `${state.teamName(item.teamId)} has agreed to another trade with ${pickName(state, pick, item.teamId)} in it, which has not gone through yet.`;
        }
      } else if (!pick && !otherPick && item.playerId === other.playerId) {
        const name = await playerName(tx, item.playerId ?? 0);
        return `${name} is in another trade that is agreed and has not gone through yet.`;
      }
    }
  }
  return null;
}

/** The trade that is agreed and waiting with this player in it, if there is one. */
export async function isPromised(
  tx: Pick<Tx, "select">,
  leagueId: number,
  playerId: number,
): Promise<boolean> {
  const [held] = await tx
    .select({ id: trades.id })
    .from(tradeItems)
    .innerJoin(trades, eq(trades.id, tradeItems.tradeId))
    .where(
      and(
        eq(trades.leagueId, leagueId),
        eq(trades.status, "accepted"),
        eq(tradeItems.playerId, playerId),
      ),
    )
    .limit(1);
  return held !== undefined;
}

/**
 * Moves the picks of later seasons that have changed hands on to the league's
 * next season, where the teams have new ids.
 */
export async function carryPicksOver(
  tx: Tx,
  league: LeagueRow,
  nextLeagueId: number,
  newTeamOf: ReadonlyMap<number | null, number>,
): Promise<void> {
  const owned = await tx
    .select()
    .from(draftPickOwners)
    .where(eq(draftPickOwners.leagueId, league.id));
  const rows = owned.flatMap((row) => {
    const originalTeamId = newTeamOf.get(row.originalTeamId);
    const ownerTeamId = newTeamOf.get(row.ownerTeamId);
    if (row.season <= league.season || originalTeamId === undefined || ownerTeamId === undefined) {
      return [];
    }
    return [
      { leagueId: nextLeagueId, season: row.season, round: row.round, originalTeamId, ownerTeamId },
    ];
  });
  if (rows.length > 0) await tx.insert(draftPickOwners).values(rows);
}
