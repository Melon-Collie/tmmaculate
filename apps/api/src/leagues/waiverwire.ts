// The waiver wire's clock and its list of players: when claims are settled,
// who is on waivers and until when. The claims themselves are in waiving.ts.
//
// This file reads and writes tables and knows nothing of the other league
// rules, so that anything that takes a player off a roster can call it.
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../db/client.ts";
import { drafts, fantasyTeams, type leagues, waiverPlayers } from "../db/schema.ts";
import { addDays, atEastern, easternDay } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;
type WaiverRules = Pick<LeagueRow, "id" | "waivers" | "freeAgents" | "waiverDays" | "waiverHour">;

/**
 * Claims are settled once a day, at an hour of US Eastern time the league
 * chooses. This is the one a league starts with.
 */
export const DEFAULT_WAIVER_HOUR = 8;

export const MAX_WAIVER_DAYS = 7;
export const DEFAULT_WAIVER_DAYS = 2;
export const MAX_FAAB_BUDGET = 10_000;
export const DEFAULT_FAAB_BUDGET = 100;

const DAY = 24 * 60 * 60 * 1000;

/** The first daily run at or after a moment, for a league whose runs are at `hour`. */
export function runAtOrAfter(moment: Date, hour: number): Date {
  const day = easternDay(moment);
  const today = atEastern(day, hour);
  return today >= moment ? today : atEastern(addDays(day, 1), hour);
}

/** The first daily run after a moment: the one that settles a claim made then. */
export function runAfter(moment: Date, hour: number): Date {
  const day = easternDay(moment);
  const today = atEastern(day, hour);
  return today > moment ? today : atEastern(addDays(day, 1), hour);
}

/** The latest daily run at or before a moment. */
export function runAtOrBefore(moment: Date, hour: number): Date {
  const day = easternDay(moment);
  const today = atEastern(day, hour);
  return today <= moment ? today : atEastern(addDays(day, -1), hour);
}

/**
 * The run that takes a player off waivers when he went on them at `from`:
 * the first one after he has been there the league's number of days. Null
 * when the league keeps nobody on waivers.
 */
export function clearingRun(league: WaiverRules, from: Date): Date | null {
  if (league.waivers === "none" || league.waiverDays === 0) return null;
  return runAtOrAfter(new Date(from.getTime() + league.waiverDays * DAY), league.waiverHour);
}

/** Puts players a team has let go on waivers, as of `at`. */
export async function putOnWaivers(
  tx: Tx,
  league: WaiverRules,
  playerIds: readonly number[],
  at: Date,
): Promise<void> {
  const clearsAt = clearingRun(league, at);
  if (!clearsAt || playerIds.length === 0) return;
  await tx
    .insert(waiverPlayers)
    .values(playerIds.map((playerId) => ({ leagueId: league.id, playerId, clearsAt })))
    .onConflictDoUpdate({
      target: [waiverPlayers.leagueId, waiverPlayers.playerId],
      set: { clearsAt },
    });
}

/** Takes players off waivers: a team has them now. */
export async function takeOffWaivers(
  tx: Tx,
  leagueId: number,
  playerIds: readonly number[],
): Promise<void> {
  if (playerIds.length === 0) return;
  await tx
    .delete(waiverPlayers)
    .where(
      and(eq(waiverPlayers.leagueId, leagueId), inArray(waiverPlayers.playerId, [...playerIds])),
    );
}

/** Puts teams in this waiver order, the first of them served first. */
export async function setWaiverOrder(tx: Tx, teamIds: readonly number[]): Promise<void> {
  for (const [index, teamId] of teamIds.entries()) {
    await tx
      .update(fantasyTeams)
      .set({ waiverPriority: index + 1 })
      .where(eq(fantasyTeams.id, teamId));
  }
}

/** Empties the league's waiver list, for a draft that is about to hand everyone out. */
export async function clearWaivers(tx: Tx, leagueId: number): Promise<void> {
  await tx.delete(waiverPlayers).where(eq(waiverPlayers.leagueId, leagueId));
}

/**
 * When the league's players come off waivers, and when a claim for one of
 * them would be settled. Answers for players who are on no team.
 */
export async function waiverClock(tx: Pick<Tx, "select">, league: WaiverRules) {
  const listed =
    league.waivers === "none"
      ? []
      : await tx
          .select({ playerId: waiverPlayers.playerId, clearsAt: waiverPlayers.clearsAt })
          .from(waiverPlayers)
          .where(eq(waiverPlayers.leagueId, league.id));
  const dropped = new Map(listed.map((row) => [row.playerId, row.clearsAt]));
  // Everyone a draft left over starts on waivers, from the moment it ended.
  const [draft] =
    league.waivers === "none"
      ? []
      : await tx
          .select({ status: drafts.status, finishedAt: drafts.finishedAt })
          .from(drafts)
          .where(eq(drafts.leagueId, league.id));
  const leftOver =
    draft?.status === "done" && draft.finishedAt ? clearingRun(league, draft.finishedAt) : null;

  /** The run he comes off waivers at. Null when he was never on them. */
  const clearsAt = (playerId: number): Date | null => {
    const own = dropped.get(playerId) ?? null;
    if (own && leftOver) return own.getTime() > leftOver.getTime() ? own : leftOver;
    return own ?? leftOver;
  };

  return {
    clearsAt,
    /**
     * The run that would settle a claim made for him at `from`. Null when no
     * claim is needed: he is a free agent the first team to ask gets.
     */
    claimRunsAt(playerId: number, from: Date): Date | null {
      if (league.waivers === "none") return null;
      const clears = clearsAt(playerId);
      if (clears && clears > from) return clears;
      return league.freeAgents === "claims" ? runAfter(from, league.waiverHour) : null;
    },
    /**
     * The run that settles a claim that was made at `from`, whatever has
     * happened to the player since: the first one after it was made, and not
     * while he is on waivers.
     */
    settlesAt(playerId: number, from: Date): Date {
      const clears = clearsAt(playerId);
      return clears && clears > from ? clears : runAfter(from, league.waiverHour);
    },
  };
}

export type WaiverClock = Awaited<ReturnType<typeof waiverClock>>;
