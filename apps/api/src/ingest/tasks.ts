// The recurring work of keeping NBA data current, built from the sync
// functions. Each task takes the current time as an argument so tests can
// stage any moment in a game day.
import { and, eq, exists, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { gameExternalIds, games, playerGameStats, teamExternalIds } from "../db/schema.ts";
import { ProviderError, type StatsProvider } from "../providers/types.ts";
import { syncBoxScore, syncGames, syncRosters, syncTeams } from "./sync.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `YYYY-MM-DD` in US Eastern time, which is how the league counts game days. */
export function leagueDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(at);
}

/** Teams and every roster. */
export async function syncReference(db: Db, provider: StatsProvider) {
  const teams = await syncTeams(db, provider);
  const players = await syncRosters(db, provider);
  return { teams, players };
}

/**
 * The games from yesterday through a week ahead, so that tip-off times are
 * known before they arrive and postponements are noticed.
 */
export async function syncSchedule(
  db: Db,
  provider: StatsProvider,
  now: Date,
  { daysBack = 1, daysAhead = 7 } = {},
) {
  // Games refer to teams, so a brand-new database needs teams first.
  const [anyTeam] = await db
    .select({ id: teamExternalIds.teamId })
    .from(teamExternalIds)
    .where(eq(teamExternalIds.provider, provider.id))
    .limit(1);
  if (!anyTeam) await syncTeams(db, provider);

  const totals = { days: 0, games: 0, created: 0, updated: 0 };
  for (let offset = -daysBack; offset <= daysAhead; offset++) {
    const result = await syncGames(db, provider, leagueDay(new Date(now.getTime() + offset * DAY)));
    totals.days++;
    totals.games += result.games.length;
    totals.created += result.created;
    totals.updated += result.updated;
  }
  return totals;
}

/** Start checking on a game this long before its scheduled tip-off. */
const TIP_OFF_LEAD = 5 * MINUTE;
/** Stop expecting a scheduled game to start once it is this late. */
const GIVE_UP_ON_START = 12 * HOUR;
/** Keep trying to capture a finished game's final box score for this long. */
const FINAL_CAPTURE_WINDOW = 48 * HOUR;

export interface BoxScoreFailure {
  gameId: number;
  error: unknown;
}

export interface LivePollResult {
  /** Games that are, or should be, in progress or just finished. */
  games: number;
  boxScores: number;
  changed: number;
  corrections: number;
  failures: BoxScoreFailure[];
}

/**
 * Creates the live poll. Call the returned function every 30 seconds or so.
 *
 * It makes no requests at all unless a game is in progress, is about to tip
 * off, or finished without its final box score being stored. When there are
 * such games it refreshes their day's scoreboard (one request per game day)
 * and fetches the box score of each one that has started.
 *
 * One game's box score failing does not stop the others; that game is retried
 * with a growing delay. A provider that is blocking us fails the whole poll
 * instead, so the scheduler backs right off.
 */
export function createLivePoll(db: Db, provider: StatsProvider) {
  const retries = new Map<number, { failures: number; notBefore: number }>();

  return async function pollLiveGames(now: Date): Promise<LivePollResult> {
    const result: LivePollResult = {
      games: 0,
      boxScores: 0,
      changed: 0,
      corrections: 0,
      failures: [],
    };

    const hasUnfinishedLine = exists(
      db
        .select({ one: sql`1` })
        .from(playerGameStats)
        .where(and(eq(playerGameStats.gameId, games.id), eq(playerGameStats.isFinal, false))),
    );
    const candidates = await db
      .select({ id: games.id, gameDay: games.gameDay, status: games.status })
      .from(games)
      .innerJoin(gameExternalIds, eq(gameExternalIds.gameId, games.id))
      .where(
        and(
          eq(gameExternalIds.provider, provider.id),
          or(
            eq(games.status, "live"),
            and(
              eq(games.status, "scheduled"),
              lte(games.startsAt, new Date(now.getTime() + TIP_OFF_LEAD)),
              gte(games.startsAt, new Date(now.getTime() - GIVE_UP_ON_START)),
            ),
            and(
              eq(games.status, "final"),
              gte(games.startsAt, new Date(now.getTime() - FINAL_CAPTURE_WINDOW)),
              or(isNull(games.boxScoreSyncedAt), hasUnfinishedLine),
            ),
          ),
        ),
      );
    result.games = candidates.length;
    if (candidates.length === 0) return result;

    // Refresh status and score for the days that have games not yet final.
    const days = new Set(candidates.filter((g) => g.status !== "final").map((g) => g.gameDay));
    for (const day of days) await syncGames(db, provider, day);

    const current = await db
      .select({ id: games.id, status: games.status })
      .from(games)
      .where(
        inArray(
          games.id,
          candidates.map((g) => g.id),
        ),
      );

    for (const game of current) {
      if (game.status !== "live" && game.status !== "final") continue;
      const retry = retries.get(game.id);
      if (retry && now.getTime() < retry.notBefore) continue;

      try {
        const box = await syncBoxScore(db, provider, game.id, now);
        retries.delete(game.id);
        result.boxScores++;
        result.changed += box.changed;
        result.corrections += box.corrections;
      } catch (error) {
        if (error instanceof ProviderError && error.kind === "blocked") throw error;
        const failures = (retry?.failures ?? 0) + 1;
        const wait = Math.min(MINUTE * 2 ** (failures - 1), 30 * MINUTE);
        retries.set(game.id, { failures, notBefore: now.getTime() + wait });
        result.failures.push({ gameId: game.id, error });
      }
    }

    return result;
  };
}

/** Look for corrections to games that started within this long. */
const CORRECTION_WINDOW = 8 * DAY;
/** A game is "recent" for this long after it starts, and checked more often. */
const RECENT_GAME = 36 * HOUR;
const RECHECK_RECENT_EVERY = 6 * HOUR;
const RECHECK_OLDER_EVERY = DAY;

export interface CorrectionSweepResult {
  checked: number;
  corrections: number;
  failures: BoxScoreFailure[];
}

/**
 * Fetches finished games' box scores again to pick up stat corrections, which
 * the league can issue for about a week. Recent games are rechecked every six
 * hours and older ones daily; a game is skipped until its recheck is due, so
 * this can be called as often as is convenient.
 */
export async function sweepCorrections(
  db: Db,
  provider: StatsProvider,
  now: Date,
): Promise<CorrectionSweepResult> {
  const recentSince = new Date(now.getTime() - RECENT_GAME);
  const due = await db
    .select({ id: games.id })
    .from(games)
    .innerJoin(gameExternalIds, eq(gameExternalIds.gameId, games.id))
    .where(
      and(
        eq(gameExternalIds.provider, provider.id),
        eq(games.status, "final"),
        gte(games.startsAt, new Date(now.getTime() - CORRECTION_WINDOW)),
        or(
          and(
            gte(games.startsAt, recentSince),
            lt(games.boxScoreSyncedAt, new Date(now.getTime() - RECHECK_RECENT_EVERY)),
          ),
          and(
            lt(games.startsAt, recentSince),
            lt(games.boxScoreSyncedAt, new Date(now.getTime() - RECHECK_OLDER_EVERY)),
          ),
        ),
      ),
    )
    .orderBy(games.startsAt);

  const result: CorrectionSweepResult = { checked: 0, corrections: 0, failures: [] };
  for (const game of due) {
    try {
      const box = await syncBoxScore(db, provider, game.id, now);
      result.checked++;
      result.corrections += box.corrections;
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "blocked") throw error;
      result.failures.push({ gameId: game.id, error });
    }
  }
  return result;
}
