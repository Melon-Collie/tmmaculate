// The recurring work of keeping NBA data current, built from the sync
// functions. Each task takes the current time as an argument so tests can
// stage any moment in a game day.
import { and, desc, eq, exists, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import {
  gameExternalIds,
  games,
  playerGameStats,
  seasonSchedules,
  teamExternalIds,
} from "../db/schema.ts";
import { ProviderError, type ProviderSeason, type StatsProvider } from "../providers/types.ts";
import { applyCorrections } from "./corrections.ts";
import { syncBoxScore, syncGames, syncRosters, syncTeams } from "./sync.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `YYYY-MM-DD` in US Eastern time, which is how the league counts game days. */
export function leagueDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(at);
}

/** Teams and every roster. */
export async function syncReference(
  db: Db,
  provider: StatsProvider,
  corrections?: Readonly<Record<string, string>>,
) {
  const teams = await syncTeams(db, provider);
  const players = await syncRosters(db, provider);
  // A player who has just arrived may be one whose position we correct.
  await applyCorrections(db, corrections);
  return { teams, players };
}

/** Games refer to teams, so a brand-new database needs teams first. */
async function ensureTeams(db: Db, provider: StatsProvider) {
  const [anyTeam] = await db
    .select({ id: teamExternalIds.teamId })
    .from(teamExternalIds)
    .where(eq(teamExternalIds.provider, provider.id))
    .limit(1);
  if (!anyTeam) await syncTeams(db, provider);
}

/**
 * The games from yesterday through two weeks ahead, so that tip-off times are
 * known before they arrive, postponements are noticed, and this fantasy week
 * and the next are always fresh.
 */
export async function syncSchedule(
  db: Db,
  provider: StatsProvider,
  now: Date,
  { daysBack = 1, daysAhead = 14 } = {},
) {
  await ensureTeams(db, provider);

  const totals = { days: 0, games: 0, created: 0, updated: 0, skipped: 0 };
  for (let offset = -daysBack; offset <= daysAhead; offset++) {
    const result = await syncGames(db, provider, leagueDay(new Date(now.getTime() + offset * DAY)));
    totals.days++;
    totals.games += result.games.length;
    totals.created += result.created;
    totals.updated += result.updated;
    totals.skipped += result.skipped;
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

/** The longest a day or game that keeps failing is left alone before another try. */
const CATCH_UP_RETRY_CAP = DAY;

const daysFrom = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const dayAfter = (day: string) => daysFrom(day, 1);

/**
 * How far before a season's first day to look for the season before it. A
 * season begins in October, so this lands in the spring of the one before.
 */
const INTO_THE_SEASON_BEFORE = -150;

export interface EarlierSeason {
  season: ProviderSeason;
  /** Days of its schedule loaded by this run. */
  scheduleDays: number;
  scheduleComplete: boolean;
}

export interface CatchUpResult {
  season: ProviderSeason;
  /** Days of the season's schedule loaded by this run. */
  scheduleDays: number;
  /** Whether the whole season's schedule has now been loaded. */
  scheduleComplete: boolean;
  /** The seasons before this one that are being kept, latest first, as far as they are known. */
  earlier: EarlierSeason[];
  /** Past days fetched again because a game on them never left "scheduled". */
  staleDays: number;
  boxScores: number;
  /** Finished games that still have no box score stored after this run. */
  boxScoresLeft: number;
  failures: BoxScoreFailure[];
}

/**
 * Creates the catch-up task, which fills in whatever the other jobs do not
 * reach. Call the returned function every few seconds; each call makes at most
 * `maxRequests` requests, so a long backfill is spread over many calls and
 * the live poll still gets its turn in between.
 *
 * In order, it:
 *
 * 1. fetches past days again when a game on them is still "scheduled" long
 *    after it should have started (the server was off when it was played);
 * 2. loads the season's whole schedule, a day at a time from the first day of
 *    preseason, remembering how far it got in `season_schedules`;
 * 3. does the same for the `pastSeasons` seasons before this one, latest first;
 * 4. fetches the box score of every finished game that has none, newest
 *    first. Of an earlier season only regular season games are fetched: they
 *    are kept for players' averages, which is all they are used for.
 *
 * On a new database that amounts to backfilling the season so far and the
 * ones before it. After that it finds nothing to do and makes one request a
 * day, to learn the season.
 *
 * A day or game that keeps failing is retried with a growing delay, up to once
 * a day, and does not hold up the rest.
 */
export function createCatchUp(
  db: Db,
  provider: StatsProvider,
  { maxRequests = 20, pastSeasons = 0 } = {},
) {
  const retries = new Map<string, { failures: number; notBefore: number }>();
  let known: { season: ProviderSeason; asOf: string } | null = null;
  // Seasons that are over do not change, so each is asked about once.
  const earlier: ProviderSeason[] = [];
  let noneBefore = false;

  return async function catchUp(now: Date): Promise<CatchUpResult> {
    let requestsLeft = maxRequests;
    const waiting = (key: string) => now.getTime() < (retries.get(key)?.notBefore ?? 0);
    const backOff = (key: string) => {
      const failures = (retries.get(key)?.failures ?? 0) + 1;
      const wait = Math.min(MINUTE * 2 ** (failures - 1), CATCH_UP_RETRY_CAP);
      retries.set(key, { failures, notBefore: now.getTime() + wait });
    };

    await ensureTeams(db, provider);

    const today = leagueDay(now);
    if (known?.asOf !== today) {
      const season = await provider.getSeason(today);
      requestsLeft--;
      if (known && known.season.year !== season.year) {
        // A new season has begun, so "the seasons before" are different ones.
        earlier.length = 0;
        noneBefore = false;
      }
      known = { season, asOf: today };
    }
    const { season } = known;
    const result: CatchUpResult = {
      season,
      scheduleDays: 0,
      scheduleComplete: false,
      earlier: [],
      staleDays: 0,
      boxScores: 0,
      boxScoresLeft: 0,
      failures: [],
    };

    const stale = await db
      .selectDistinct({ day: games.gameDay })
      .from(games)
      .innerJoin(gameExternalIds, eq(gameExternalIds.gameId, games.id))
      .where(
        and(
          eq(gameExternalIds.provider, provider.id),
          eq(games.status, "scheduled"),
          lt(games.startsAt, new Date(now.getTime() - GIVE_UP_ON_START)),
        ),
      )
      .orderBy(desc(games.gameDay));
    for (const { day } of stale) {
      if (requestsLeft <= 0) break;
      const key = `day:${day}`;
      if (waiting(key)) continue;
      // If the game is still "scheduled" afterwards (the provider dropped it,
      // or moved it without saying so), this day comes up again, so back off
      // whether or not the request works.
      backOff(key);
      requestsLeft--;
      await syncGames(db, provider, day);
      result.staleDays++;
    }

    /** Loads as much of a season's schedule as this run has requests for. */
    async function loadSchedule(of: ProviderSeason) {
      const [progress] = await db
        .select({ loadedThrough: seasonSchedules.loadedThrough })
        .from(seasonSchedules)
        .where(and(eq(seasonSchedules.provider, provider.id), eq(seasonSchedules.season, of.year)));
      let next = progress ? dayAfter(progress.loadedThrough) : of.startDay;
      let days = 0;
      while (requestsLeft > 0 && next <= of.endDay) {
        requestsLeft--;
        await syncGames(db, provider, next);
        await db
          .insert(seasonSchedules)
          .values({ provider: provider.id, season: of.year, loadedThrough: next })
          .onConflictDoUpdate({
            target: [seasonSchedules.provider, seasonSchedules.season],
            set: { loadedThrough: next },
          });
        days++;
        next = dayAfter(next);
      }
      return { days, complete: next > of.endDay };
    }

    const current = await loadSchedule(season);
    result.scheduleDays = current.days;
    result.scheduleComplete = current.complete;

    // Earlier seasons wait for this one, and each for the one after it.
    let after = season;
    for (let index = 0; index < pastSeasons && result.scheduleComplete; index++) {
      let before = earlier[index];
      if (!before) {
        if (noneBefore || requestsLeft <= 0) break;
        requestsLeft--;
        before = await provider.getSeason(daysFrom(after.startDay, INTO_THE_SEASON_BEFORE));
        if (before.year >= after.year) {
          // The provider does not go back that far.
          noneBefore = true;
          break;
        }
        earlier[index] = before;
      }
      const loaded = await loadSchedule(before);
      result.earlier.push({
        season: before,
        scheduleDays: loaded.days,
        scheduleComplete: loaded.complete,
      });
      if (!loaded.complete) break;
      after = before;
    }

    // The live poll looks after games that finished in the last two days.
    const missing = await db
      .select({ id: games.id })
      .from(games)
      .innerJoin(gameExternalIds, eq(gameExternalIds.gameId, games.id))
      .where(
        and(
          eq(gameExternalIds.provider, provider.id),
          eq(games.status, "final"),
          isNull(games.boxScoreSyncedAt),
          lt(games.startsAt, new Date(now.getTime() - FINAL_CAPTURE_WINDOW)),
          or(gte(games.season, season.year), eq(games.stage, "regular")),
        ),
      )
      .orderBy(desc(games.startsAt));
    result.boxScoresLeft = missing.length;
    for (const game of missing) {
      if (requestsLeft <= 0) break;
      const key = `game:${game.id}`;
      if (waiting(key)) continue;
      requestsLeft--;
      try {
        await syncBoxScore(db, provider, game.id, now);
        retries.delete(key);
        result.boxScores++;
        result.boxScoresLeft--;
      } catch (error) {
        if (error instanceof ProviderError && error.kind === "blocked") throw error;
        backOff(key);
        result.failures.push({ gameId: game.id, error });
      }
    }

    return result;
  };
}
