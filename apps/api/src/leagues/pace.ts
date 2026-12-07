// What a game in progress is heading for: the player's line so far, and the
// rest of the game played the way he has been playing lately. The forecast
// counts a live game this way, and a lineup says it of each player who is on
// the floor. It imports nothing but the schema, so both can call it.
import {
  earnsBonus,
  NBA_STAT_KEYS,
  type ScoringRules,
  type StatLine,
  scoreStatLine,
  scoreTotals,
} from "@tmmaculate/scoring";
import { inArray, sql } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { games, playerGameStats } from "../db/schema.ts";

/** A player's usual night is one of this many of his latest games. */
export const HISTORY_GAMES = 30;

/** How far back to look for them, in his team's games, sat out or not. */
const RECENT_LINES = 45;

const REGULATION_MINUTES = 48;
const PERIOD_MINUTES = 12;
const OVERTIME_MINUTES = 5;

/** How long a game takes from tip-off to the end, for one whose clock we were not told. */
const GAME_TAKES = 2.4 * 60 * 60 * 1000;

/**
 * The minutes left in a period, from the clock as a data source shows it:
 * "7:42", "Q3 7:42", "42.1" for seconds. Null for no clock at all, and 0 for
 * words without a time in them ("Half", "End of 3rd"), which are said
 * between periods.
 */
function minutesOn(clock: string | null): number | null {
  if (clock === null || clock.trim() === "") return null;
  const time = /(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(clock);
  if (time) return Number(time[1]) + Number(time[2]) / 60;
  const seconds = /^\s*(\d{1,2}(?:\.\d+)?)\s*$/.exec(clock);
  return seconds ? Number(seconds[1]) / 60 : 0;
}

/**
 * How much of a game in progress is still to be played, as a share of a
 * whole game: 1 at the tip-off, 0.5 at the half, and a little more than
 * nothing in overtime, which only ever has its own five minutes left.
 *
 * A game whose period we were not told goes by the time since it tipped off,
 * in tenths so that the answer does not change with every request.
 */
export function shareLeft(
  game: { period: number | null; clock: string | null; startsAt: Date },
  at: Date,
): number {
  if (game.period === null || game.period < 1) {
    const gone = (at.getTime() - game.startsAt.getTime()) / GAME_TAKES;
    return Math.min(1, Math.max(0.1, Math.round((1 - gone) * 10) / 10));
  }
  const overtime = game.period > 4;
  const length = overtime ? OVERTIME_MINUTES : PERIOD_MINUTES;
  const inPeriod = Math.min(length, minutesOn(game.clock) ?? length / 2);
  const left = overtime ? inPeriod : (4 - game.period) * PERIOD_MINUTES + inPeriod;
  return left / REGULATION_MINUTES;
}

/**
 * What a game in progress is worth in the end if the player goes on as he
 * did in one of his earlier games: his line so far, plus that game's line
 * for the share of a game still to play. The weights count the fractions
 * that gives (0.3 of a steal); a bonus is earned or not by the line rounded
 * to whole numbers, as a real one would be.
 */
export function finishedLike(
  soFar: StatLine,
  like: StatLine,
  left: number,
  rules: ScoringRules,
): number {
  const exact: StatLine = {};
  const whole: StatLine = {};
  for (const key of NBA_STAT_KEYS) {
    const value = (soFar[key] ?? 0) + left * (like[key] ?? 0);
    exact[key] = value;
    whole[key] = Math.round(value);
  }
  const points = scoreTotals(
    exact,
    rules.bonuses.map((bonus) => (earnsBonus(whole, bonus) ? 1 : 0)),
    rules,
  );
  return Math.round(points * 100) / 100;
}

/**
 * Every way a game in progress may end, one for each of the player's `usual`
 * games: `finishedLike` each of them. With none to go by, it ends as it
 * stands.
 */
export function headingFor(
  soFar: StatLine,
  usual: readonly StatLine[],
  left: number,
  rules: ScoringRules,
): number[] {
  return usual.length === 0
    ? [scoreStatLine(soFar, rules)]
    : usual.map((like) => finishedLike(soFar, like, left, rules));
}

/**
 * Each of the players' latest regular season games, newest first: whether
 * he played, his line, and what it was worth under the league's rules if he
 * did.
 */
export async function recentGames(tx: Db | Tx, rules: ScoringRules, playerIds: number[]) {
  const byPlayer = new Map<number, { played: boolean; points: number; stats: StatLine }[]>();
  if (playerIds.length === 0) return byPlayer;
  const rows = await tx.execute<{ player_id: number; did_not_play: boolean; stats: StatLine }>(sql`
    select player_id, did_not_play, stats
    from (
      select ${playerGameStats.playerId} as player_id,
             ${playerGameStats.didNotPlay} as did_not_play,
             ${playerGameStats.stats} as stats,
             row_number() over (
               partition by ${playerGameStats.playerId}
               order by ${games.startsAt} desc, ${games.id} desc
             ) as nth
      from ${playerGameStats}
      join ${games} on ${games.id} = ${playerGameStats.gameId}
      where ${inArray(playerGameStats.playerId, playerIds)}
        and ${games.stage} = 'regular'
        and ${games.status} = 'final'
    ) latest
    where nth <= ${RECENT_LINES}::int
    order by player_id, nth
  `);
  for (const row of rows) {
    const lines = byPlayer.get(row.player_id) ?? [];
    lines.push({
      played: !row.did_not_play,
      // The line of a game he sat out is empty and would pass every "at most" bonus.
      points: row.did_not_play ? 0 : scoreStatLine(row.stats, rules),
      stats: row.stats,
    });
    byPlayer.set(row.player_id, lines);
  }
  return byPlayer;
}
