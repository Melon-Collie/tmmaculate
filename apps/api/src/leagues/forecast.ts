// The forecast: how the open week is likely to end. For every team, the score
// it can expect to finish on, and for every matchup, each side's chance of
// winning it.
//
// This file reads what a team's week looks like right now and what its
// players have been doing lately; `simulation.ts` plays the rest of the week
// out from there. A game in progress starts from what the player has done in
// it so far. Nothing is stored. A team's week is played out again only
// when something about it has changed, and with the same draws when it has
// not, so the numbers stand still between two games.
import { createHash } from "node:crypto";
import {
  earnsBonus,
  NBA_STAT_KEYS,
  type ScoringRules,
  type StatLine,
  scoreStatLine,
  scoreTotals,
} from "@tmmaculate/scoring";
import { and, asc, between, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { WeekForecast } from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  leaguePlayerPositions,
  type leagues,
  matchups,
  playerGameStats,
  playerInjuries,
  players,
  rosterPlayers,
} from "../db/schema.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { locksOf, openSlots, sumOf } from "./lineups.ts";
import { toPositions } from "./positions.ts";
import {
  chanceToBeat,
  type GameToCome,
  meanOf,
  playOut,
  type SimPlayer,
  type SimTeam,
  seeded,
} from "./simulation.ts";
import { currentWeek, lastDayOf } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;
type Injury = (typeof playerInjuries.status.enumValues)[number];

/** How many times a team's week is played out. */
const RUNS = 2000;

/** A game to come is drawn from this many of the player's latest games. */
const HISTORY_GAMES = 30;

/** How far back to look for them, in his team's games, sat out or not. */
const RECENT_LINES = 45;

/** How many of his team's latest games say whether he is playing these days. */
const FORM_LINES = 8;

/** How much less each of those counts than the one after it. */
const FORM_FADE = 0.6;

/** Nobody is certain to play: rest, illness, a late scratch. */
const SUREST = 0.95;

/**
 * How likely a player on the injury report is to play. These are our own
 * reading of the words, not anything measured.
 */
const CHANCE_WHEN: Record<Injury, number> = {
  out: 0,
  suspended: 0,
  doubtful: 0.25,
  questionable: 0.5,
  day_to_day: 0.5,
  other: 0.5,
  probable: 0.85,
};

/** For a player who is out, from the day he is expected back. */
const CHANCE_ONCE_BACK = 0.5;

/**
 * How likely a player is to play in a game on `day`. One on the injury
 * report goes by what it says. Anyone else goes by how many of his team's
 * latest games he played in, the newest counting most: a regular gets close
 * to certain, a player back from a long absence gets there in a few games,
 * and one who rarely leaves the bench stays low.
 */
export function chanceOfPlaying(
  recent: readonly boolean[],
  injury: { status: Injury; expectedReturn: string | null } | null,
  day: string,
): number {
  if (injury) {
    const back = injury.expectedReturn !== null && day >= injury.expectedReturn;
    return back && CHANCE_WHEN[injury.status] === 0 ? CHANCE_ONCE_BACK : CHANCE_WHEN[injury.status];
  }
  let played = 0;
  let all = 0;
  recent.slice(0, FORM_LINES).forEach((did, index) => {
    const weight = FORM_FADE ** index;
    all += weight;
    if (did) played += weight;
  });
  return all === 0 ? 0 : Math.min(SUREST, played / all);
}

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

/** The latest weeks played out, by what went into them. */
const remembered = new Map<string, Float64Array>();
const REMEMBERED = 500;

/**
 * The team's final scores over `RUNS` weeks, and whether they had to be
 * worked out. The draws are seeded by the team's week itself, so the same
 * week gives the same scores on any server and after a restart.
 */
function finalsOf(team: SimTeam): { finals: Float64Array; fresh: boolean } {
  const digest = createHash("sha256")
    .update(JSON.stringify([RUNS, team]))
    .digest();
  const key = digest.toString("base64");
  const known = remembered.get(key);
  if (known) {
    // Moved to the end: the first in the map is the one unused the longest.
    remembered.delete(key);
    remembered.set(key, known);
    return { finals: known, fresh: false };
  }
  const finals = playOut(team, RUNS, seeded(digest.readUInt32LE(0)));
  remembered.set(key, finals);
  if (remembered.size > REMEMBERED) {
    const oldest = remembered.keys().next();
    if (!oldest.done) remembered.delete(oldest.value);
  }
  return { finals, fresh: true };
}

/** Lets other requests in between two teams: a week played out is a few dozen milliseconds of sums. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Each of the players' latest regular season games, newest first: whether
 * he played, his line, and what it was worth under the league's rules if he
 * did.
 */
async function recentGames(tx: Db | Tx, rules: ScoringRules, playerIds: number[]) {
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

/**
 * The forecast for the week that is open at `at`. The league must be settled
 * first. A league that has ended has none.
 */
export async function forecastOf(tx: Db | Tx, league: LeagueRow, at: Date): Promise<WeekForecast> {
  const week = currentWeek(at);
  if (league.endedAt) return { week, teams: [], matchups: [] };
  const rules = league.scoringRules as ScoringRules;

  const [teams, pairings, locks, roster] = await Promise.all([
    tx
      .select({ id: fantasyTeams.id, name: fantasyTeams.name })
      .from(fantasyTeams)
      .where(eq(fantasyTeams.leagueId, league.id))
      .orderBy(asc(fantasyTeams.id)),
    tx
      .select({ id: matchups.id, homeTeamId: matchups.homeTeamId, awayTeamId: matchups.awayTeamId })
      .from(matchups)
      .where(and(eq(matchups.leagueId, league.id), eq(matchups.week, week)))
      .orderBy(asc(matchups.id)),
    locksOf(tx, league, week),
    tx
      .select({
        teamId: rosterPlayers.teamId,
        playerId: rosterPlayers.playerId,
        acquiredAt: rosterPlayers.acquiredAt,
        position: positionLabel,
        nbaTeamId: players.teamId,
        injury: playerInjuries.status,
        expectedReturn: playerInjuries.expectedReturn,
      })
      .from(rosterPlayers)
      .innerJoin(players, eq(players.id, rosterPlayers.playerId))
      .leftJoin(leaguePlayerPositions, ownPositions(rosterPlayers.leagueId))
      .leftJoin(playerInjuries, eq(playerInjuries.playerId, players.id))
      .where(eq(rosterPlayers.leagueId, league.id))
      .orderBy(asc(rosterPlayers.playerId)),
  ]);

  const lockedIds = new Set(locks.map(({ lock }) => lock.player.id));
  // A player already locked has nothing more to add this week.
  const waiting = roster.filter((row) => !lockedIds.has(row.playerId));
  const playerIds = waiting.map((row) => row.playerId);
  const nbaTeamIds = [...new Set(waiting.flatMap((row) => row.nbaTeamId ?? []))];

  const [schedule, recent] = await Promise.all([
    nbaTeamIds.length === 0
      ? []
      : tx
          .select({
            id: games.id,
            day: games.gameDay,
            startsAt: games.startsAt,
            status: games.status,
            period: games.period,
            clock: games.clock,
            homeTeamId: games.homeTeamId,
            awayTeamId: games.awayTeamId,
          })
          .from(games)
          .where(
            and(
              eq(games.stage, "regular"),
              notInArray(games.status, ["postponed", "cancelled"]),
              between(games.gameDay, week, lastDayOf(week)),
              or(inArray(games.homeTeamId, nbaTeamIds), inArray(games.awayTeamId, nbaTeamIds)),
            ),
          )
          .orderBy(asc(games.startsAt), asc(games.id)),
    recentGames(tx, rules, playerIds),
  ]);

  // Every NBA team's latest game to have tipped off this week, and those after it.
  const latest = new Map<number, (typeof schedule)[number]>();
  const toCome = new Map<number, (typeof schedule)[number][]>();
  for (const game of schedule) {
    for (const side of [game.homeTeamId, game.awayTeamId]) {
      if (game.startsAt <= at) latest.set(side, game);
      else toCome.set(side, [...(toCome.get(side) ?? []), game]);
    }
  }
  // The lines of those: of a finished game to lock it, of one in progress to go on from.
  const tipped = [...new Set(latest.values())];
  const lines =
    tipped.length === 0 || playerIds.length === 0
      ? []
      : await tx
          .select({
            gameId: playerGameStats.gameId,
            playerId: playerGameStats.playerId,
            didNotPlay: playerGameStats.didNotPlay,
            stats: playerGameStats.stats,
          })
          .from(playerGameStats)
          .where(
            and(
              inArray(
                playerGameStats.gameId,
                tipped.map((game) => game.id),
              ),
              inArray(playerGameStats.playerId, playerIds),
            ),
          );
  const lineOf = new Map(lines.map((line) => [`${line.gameId}:${line.playerId}`, line]));

  /** A player's week from here, as the simulation wants it. */
  const simPlayer = (row: (typeof waiting)[number]): SimPlayer | null => {
    if (row.nbaTeamId === null) return null;
    const past = recent.get(row.playerId) ?? [];
    const played = past.filter((game) => game.played).slice(0, HISTORY_GAMES);
    const form = past.map((game) => game.played);
    const injury =
      row.injury === null ? null : { status: row.injury, expectedReturn: row.expectedReturn };
    const toPlay = (game: (typeof schedule)[number]): GameToCome => ({
      at: game.startsAt.getTime(),
      plays: chanceOfPlaying(form, injury, game.day),
    });

    /** A game that has tipped off and is not over, going by what he has done in it. */
    const inProgress = (game: (typeof schedule)[number]): GameToCome => {
      const line = lineOf.get(`${game.id}:${row.playerId}`);
      // Nothing is known of it yet: it is a game like any other to come.
      if (game.status !== "live" || !line) return toPlay(game);
      const left = shareLeft(game, at);
      if (line.didNotPlay) {
        // He has not been on the floor. The later it gets, the less likely he will be.
        return {
          at: game.startsAt.getTime(),
          plays: toPlay(game).plays * left,
          outcomes: played.map((like) => finishedLike({}, like.stats, left, rules)),
        };
      }
      return {
        at: game.startsAt.getTime(),
        plays: 1,
        outcomes:
          played.length === 0
            ? [scoreStatLine(line.stats, rules)]
            : played.map((like) => finishedLike(line.stats, like.stats, left, rules)),
      };
    };

    const last = latest.get(row.nbaTeamId);
    const coming = (toCome.get(row.nbaTeamId) ?? []).map(toPlay);
    let held: number | null = null;
    // Only a game he was on this team for is the team's to lock.
    if (last && row.acquiredAt <= last.startsAt) {
      if (last.status !== "final") coming.unshift(inProgress(last));
      else {
        const line = lineOf.get(`${last.id}:${row.playerId}`);
        if (line && !line.didNotPlay) held = scoreStatLine(line.stats, rules);
      }
    }
    if (held === null && coming.length === 0) return null;
    return {
      positions: toPositions(row.position),
      history: played.map((game) => game.points),
      waiting: held,
      games: coming,
    };
  };

  const finals = new Map<number, Float64Array>();
  const forecast: WeekForecast["teams"] = [];
  for (const team of teams) {
    const mine = locks.filter((lock) => lock.teamId === team.id);
    const score = sumOf(mine.map(({ lock }) => lock.fantasyPoints));
    const result = finalsOf({
      open: openSlots(league.lineupSlots, mine),
      locked: score,
      players: waiting
        .filter((row) => row.teamId === team.id)
        .flatMap((row) => simPlayer(row) ?? []),
    });
    if (result.fresh) await breathe();
    finals.set(team.id, result.finals);
    forecast.push({ team, score, projected: Math.round(meanOf(result.finals) * 10) / 10 });
  }

  return {
    week,
    teams: forecast,
    matchups: pairings.flatMap((pairing) => {
      const home = finals.get(pairing.homeTeamId);
      const away = finals.get(pairing.awayTeamId);
      if (!home || !away) return [];
      const chance = Math.round(chanceToBeat(home, away) * 1000) / 1000;
      return [{ id: pairing.id, home: chance, away: Math.round((1 - chance) * 1000) / 1000 }];
    }),
  };
}
