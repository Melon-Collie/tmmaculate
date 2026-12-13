// Closing a league's weeks. When a week closes, every lineup slot still empty
// is filled with the best last games of players nobody locked, the week is
// marked closed, and its results and its wrap-up go into the feed.
//
// Nothing runs at the moment a week closes. The next request that reads or
// changes the league's lineups or rosters closes whatever is due first, under
// the league's row lock, so the result is the same as if it had happened on
// time: a roster cannot change between the close and the fill.
import { type ScoringRules, scoreStatLine } from "@tmmaculate/scoring";
import { and, between, eq, inArray, max } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  leaguePlayerPositions,
  leagues,
  leagueWeeks,
  lineupLocks,
  playerGameStats,
  players,
  rosterPlayers,
} from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";
import { hasPicksDue, makeDuePicks } from "./drafting.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { weekClosed, weekWrappedUp } from "./feeditems.ts";
import { rememberForecast } from "./forecast.ts";
import { advancePlayoffs } from "./playoffs.ts";
import { fillOpenSlots, SLOT_ORDER, toPositions } from "./positions.ts";
import { hasTradesDue, tradesDue } from "./trading.ts";
import { hasClaimsDue, nextClaimRun, settleClaims } from "./waiving.ts";
import { addDays, closesAt, lastClosedWeek, lastDayOf, weekOf } from "./weeks.ts";
import { weighWeek } from "./wrapup.ts";

const EASTERN_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

type LeagueRow = typeof leagues.$inferSelect;

/** The first week a league can have lineups for: the one it was created in. */
export const firstWeekOf = (league: Pick<LeagueRow, "createdAt">) =>
  weekOf(EASTERN_DAY.format(league.createdAt));

/** At most this many weeks are closed in one go, for a league nobody opened in a year. */
const MAX_WEEKS_AT_ONCE = 60;

/** At most this many waiver runs are settled in one go. */
const MAX_RUNS_AT_ONCE = 500;

/** Whether the league has a week that should be closed and is not yet. */
export async function hasWeeksToClose(
  tx: Pick<Tx, "select">,
  league: LeagueRow,
  now: Date,
): Promise<boolean> {
  if (league.endedAt) return false;
  const due = lastClosedWeek(now);
  if (firstWeekOf(league) > due) return false;
  const [latest] = await tx
    .select({ week: max(leagueWeeks.week) })
    .from(leagueWeeks)
    .where(eq(leagueWeeks.leagueId, league.id));
  return !latest?.week || latest.week < due;
}

/**
 * Brings the league up to date before anything is read from it: closes its
 * due weeks, makes its due draft picks, carries out the trades whose review
 * has run out and settles the waiver claims whose run has come.
 */
export async function settle(db: Db, league: LeagueRow, now: Date): Promise<void> {
  if (!(await anythingDue(db, league, now))) return;
  await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(leagues).where(eq(leagues.id, league.id)).for("update");
    if (!locked) return;
    await leagueChanged(tx, league.id);
    await closeDueWeeks(tx, locked, now);
  });
}

/** Whether `closeDueWeeks` would find something to do. */
async function anythingDue(db: Db | Tx, league: LeagueRow, now: Date): Promise<boolean> {
  return (
    (await hasWeeksToClose(db, league, now)) ||
    (await hasPicksDue(db, league.id, now)) ||
    (league.endedAt === null &&
      ((await hasTradesDue(db, league.id, now)) || (await hasClaimsDue(db, league, now))))
  );
}

/**
 * `closeDueWeeks` for a change taken on `quietly` (see `lockAsMember`): what
 * was due is the whole league's business even when the change that came
 * across it is not, so the league is told if anything was.
 */
export async function closeDueWeeksQuietly(tx: Tx, league: LeagueRow, now: Date): Promise<void> {
  if (await anythingDue(tx, league, now)) await leagueChanged(tx, league.id);
  await closeDueWeeks(tx, league, now);
}

/**
 * Closes every week of the league that is due. The caller must hold the
 * league's row lock.
 *
 * Draft picks that are due are made first. A pick puts a player on a roster
 * as of its own deadline, and a close only counts games a player was on the
 * team for, so the two come out right in whichever order they fell.
 *
 * Trades whose review has run out and waiver claims whose run has come are
 * dealt with in between, in the order they fell: one that was due before a
 * week closed moves its players first, so the week's empty slots are filled
 * from the rosters as they stood.
 */
export async function closeDueWeeks(tx: Tx, league: LeagueRow, now: Date): Promise<void> {
  // A league whose next season has started is history: its weeks were closed
  // up to that moment and no more of them close.
  if (league.endedAt) return;
  await makeDuePicks(tx, league, now);
  const due = lastClosedWeek(now);
  const [latest] = await tx
    .select({ week: max(leagueWeeks.week) })
    .from(leagueWeeks)
    .where(eq(leagueWeeks.leagueId, league.id));
  let week = latest?.week ? addDays(latest.week, 7) : firstWeekOf(league);
  const earliest = addDays(due, -7 * (MAX_WEEKS_AT_ONCE - 1));
  if (week < earliest) week = earliest;
  const trades = await tradesDue(tx, league, now);
  /** Carries out the trades and settles the claims that were due by a moment. */
  const catchUpTo = async (moment: Date) => {
    // Every pass settles a run or finds none, so this ends; the limit is for
    // a mistake that would otherwise hold the league's lock for good.
    for (let runs = 0; runs < MAX_RUNS_AT_ONCE; runs++) {
      const run = await nextClaimRun(tx, league, moment);
      if (!run) break;
      await trades.carryOutUntil(run);
      await settleClaims(tx, league, run);
    }
    await trades.carryOutUntil(moment);
  };
  let closed = false;
  for (; week <= due; week = addDays(week, 7)) {
    await catchUpTo(closesAt(week));
    await closeWeek(tx, league, week);
    closed = true;
  }
  if (closed) await rememberWeekAhead(tx, league, now);
  await catchUpTo(now);
}

/**
 * Has the forecast of the week that has just begun written down. It is a
 * note for later and must not stand in the way of the close, so it is made
 * in a transaction of its own inside this one and given up if it fails.
 */
async function rememberWeekAhead(tx: Tx, league: LeagueRow, now: Date): Promise<void> {
  try {
    await tx.transaction((inner) => rememberForecast(inner, league, now));
  } catch (error) {
    console.error(`The forecast of league ${league.id} was not written down:`, error);
  }
}

async function closeWeek(tx: Tx, league: LeagueRow, week: string): Promise<void> {
  const roster = await tx
    .select({
      teamId: rosterPlayers.teamId,
      playerId: rosterPlayers.playerId,
      acquiredAt: rosterPlayers.acquiredAt,
      position: positionLabel,
      nbaTeamId: players.teamId,
    })
    .from(rosterPlayers)
    .innerJoin(players, eq(players.id, rosterPlayers.playerId))
    .leftJoin(leaguePlayerPositions, ownPositions(rosterPlayers.leagueId))
    .where(eq(rosterPlayers.leagueId, league.id));

  const fills = roster.length === 0 ? [] : await fillsFor(tx, league, week, roster);
  if (fills.length > 0) await tx.insert(lineupLocks).values(fills);
  await freezePoints(tx, league, week);
  // While the rosters are still the ones the week was played with.
  const wrapUp = await weighWeek(tx, league, week, roster);
  await tx.insert(leagueWeeks).values({ leagueId: league.id, week });
  await advancePlayoffs(tx, league.id, week);
  await weekClosed(tx, league.id, week, closesAt(week));
  if (wrapUp) await weekWrappedUp(tx, league.id, week, closesAt(week));
}

/**
 * Writes down what every locked game of the week is worth, under the rules
 * and the stat lines as they are now. From here on that is the week's score:
 * a later stat correction or rule change does not reach back into it.
 */
async function freezePoints(tx: Tx, league: LeagueRow, week: string): Promise<void> {
  const locks = await tx
    .select({
      id: lineupLocks.id,
      stats: playerGameStats.stats,
      didNotPlay: playerGameStats.didNotPlay,
    })
    .from(lineupLocks)
    .leftJoin(
      playerGameStats,
      and(
        eq(playerGameStats.gameId, lineupLocks.gameId),
        eq(playerGameStats.playerId, lineupLocks.playerId),
      ),
    )
    .where(and(eq(lineupLocks.leagueId, league.id), eq(lineupLocks.week, week)));
  for (const lock of locks) {
    // A line corrected to "did not play" after the lock is worth nothing, not
    // the bonuses an empty line would pass.
    const points =
      lock.stats && !lock.didNotPlay
        ? scoreStatLine(lock.stats, league.scoringRules as ScoringRules)
        : 0;
    await tx
      .update(lineupLocks)
      .set({ points: Math.round(points * 100) })
      .where(eq(lineupLocks.id, lock.id));
  }
}

async function fillsFor(
  tx: Tx,
  league: LeagueRow,
  week: string,
  roster: {
    teamId: number;
    playerId: number;
    acquiredAt: Date;
    position: string | null;
    nbaTeamId: number | null;
  }[],
) {
  // Each NBA team's last finished game of the week.
  const finished = await tx
    .select({
      id: games.id,
      startsAt: games.startsAt,
      homeTeamId: games.homeTeamId,
      awayTeamId: games.awayTeamId,
    })
    .from(games)
    .where(
      and(
        eq(games.stage, "regular"),
        eq(games.status, "final"),
        between(games.gameDay, week, lastDayOf(week)),
      ),
    )
    .orderBy(games.startsAt);
  const lastGame = new Map<number, { id: number; startsAt: Date }>();
  for (const game of finished) {
    lastGame.set(game.homeTeamId, game);
    lastGame.set(game.awayTeamId, game);
  }
  if (lastGame.size === 0) return [];

  const lines = await tx
    .select({
      gameId: playerGameStats.gameId,
      playerId: playerGameStats.playerId,
      didNotPlay: playerGameStats.didNotPlay,
      stats: playerGameStats.stats,
    })
    .from(playerGameStats)
    .where(
      and(
        inArray(playerGameStats.gameId, [...new Set([...lastGame.values()].map((g) => g.id))]),
        inArray(
          playerGameStats.playerId,
          roster.map((row) => row.playerId),
        ),
      ),
    );
  const lineOf = new Map(lines.map((line) => [`${line.gameId}:${line.playerId}`, line]));

  const locked = await tx
    .select({
      teamId: lineupLocks.teamId,
      playerId: lineupLocks.playerId,
      slot: lineupLocks.slot,
    })
    .from(lineupLocks)
    .where(and(eq(lineupLocks.leagueId, league.id), eq(lineupLocks.week, week)));

  const teams = await tx
    .select({ id: fantasyTeams.id })
    .from(fantasyTeams)
    .where(eq(fantasyTeams.leagueId, league.id));

  return teams.flatMap((team) => {
    const mine = locked.filter((lock) => lock.teamId === team.id);
    const open = { ...league.lineupSlots };
    for (const slot of SLOT_ORDER) {
      open[slot] = Math.max(0, open[slot] - mine.filter((lock) => lock.slot === slot).length);
    }
    const candidates = roster
      .filter((row) => row.teamId === team.id)
      .filter((row) => !mine.some((lock) => lock.playerId === row.playerId))
      .flatMap((row) => {
        const game = row.nbaTeamId === null ? undefined : lastGame.get(row.nbaTeamId);
        // Only a game he was on this team for counts.
        if (!game || row.acquiredAt > game.startsAt) return [];
        const line = lineOf.get(`${game.id}:${row.playerId}`);
        if (!line || line.didNotPlay) return [];
        return [
          {
            id: row.playerId,
            gameId: game.id,
            positions: toPositions(row.position),
            points: scoreStatLine(line.stats, league.scoringRules as ScoringRules),
          },
        ];
      });
    return fillOpenSlots(open, candidates).map(({ slot, candidate }) => ({
      leagueId: league.id,
      teamId: team.id,
      week,
      slot,
      playerId: candidate.id,
      gameId: candidate.gameId,
      auto: true,
    }));
  });
}
