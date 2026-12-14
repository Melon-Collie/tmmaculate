// The playoffs in the database: seeding the teams when the regular season
// ends and making each round's matchups when the round before it closes.
//
// This runs as part of closing a week (see closing.ts), so a round always
// exists by the time its week is the current one.
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  leagues,
  lineupLocks,
  matchups,
  playoffSeeds,
  schedules,
} from "../db/schema.ts";
import { playoffRound, playoffWinner, roundsFor } from "./bracket.ts";
import { rankTeams } from "./standings.ts";
import { addDays } from "./weeks.ts";

export type ScheduleRow = typeof schedules.$inferSelect;
export type MatchupRow = typeof matchups.$inferSelect;

/** The Monday of the regular season's last week. */
export const lastRegularWeek = (schedule: ScheduleRow) =>
  addDays(schedule.firstWeek, (schedule.weeks - 1) * 7);

/** The Monday of a playoff round's week. Rounds are numbered from 1. */
export const playoffWeek = (schedule: ScheduleRow, round: number) =>
  addDays(lastRegularWeek(schedule), round * 7);

export interface WeekScore {
  /** The lineup's points for the week, in hundredths. */
  total: number;
  /** Its best single game, in hundredths. */
  best: number;
}

const NOTHING: WeekScore = { total: 0, best: 0 };

/**
 * Every team's frozen score in the league's closed weeks, looked up by team
 * and week. A team that locked nothing scored nothing.
 */
export async function frozenScores(tx: Db | Tx, leagueId: number) {
  const rows = await tx
    .select({
      teamId: lineupLocks.teamId,
      week: lineupLocks.week,
      total: sql<number>`sum(${lineupLocks.points})::int`,
      best: sql<number>`max(${lineupLocks.points})::int`,
    })
    .from(lineupLocks)
    .where(and(eq(lineupLocks.leagueId, leagueId), isNotNull(lineupLocks.points)))
    .groupBy(lineupLocks.teamId, lineupLocks.week);
  const scores = new Map(
    rows.map((row) => [`${row.teamId}:${row.week}`, { total: row.total, best: row.best }]),
  );
  return (teamId: number, week: string): WeekScore => scores.get(`${teamId}:${week}`) ?? NOTHING;
}

type ScoreOf = (teamId: number, week: string) => WeekScore;

/** Which side of a playoff matchup went through, once its week has closed. */
export function decided(row: MatchupRow, scoreOf: ScoreOf) {
  const side = (teamId: number, seed: number | null) => {
    const score = scoreOf(teamId, row.week);
    return { score: score.total, best: score.best, seed: seed ?? 0 };
  };
  return playoffWinner(side(row.homeTeamId, row.homeSeed), side(row.awayTeamId, row.awaySeed));
}

/**
 * Called when a week of the league has just closed. Seeds the playoffs if it
 * was the last week of the regular season, and makes the next playoff round
 * if there is one. The caller holds the league's row lock.
 */
export async function advancePlayoffs(tx: Tx, leagueId: number, week: string): Promise<void> {
  const [schedule] = await tx.select().from(schedules).where(eq(schedules.leagueId, leagueId));
  if (!schedule || schedule.playoffTeams < 2) return;
  const rounds = roundsFor(schedule.playoffTeams);
  // 0 when the regular season has just ended, 1 after the first round, and so on.
  const closed = Array.from({ length: rounds }, (_, index) => index).find(
    (index) => playoffWeek(schedule, index) === week,
  );
  if (closed === undefined) return;

  const rows = await tx.select().from(matchups).where(eq(matchups.leagueId, leagueId));
  const scoreOf = await frozenScores(tx, leagueId);

  if (closed === 0) {
    const teams = await tx
      .select({ id: fantasyTeams.id, name: fantasyTeams.name })
      .from(fantasyTeams)
      .where(eq(fantasyTeams.leagueId, leagueId));
    const [league] = await tx
      .select({ tiebreaker: leagues.tiebreaker })
      .from(leagues)
      .where(eq(leagues.id, leagueId));
    const table = rankTeams(
      teams,
      rows
        .filter((row) => row.kind === "regular")
        .map((row) => ({
          homeTeamId: row.homeTeamId,
          awayTeamId: row.awayTeamId,
          homeScore: scoreOf(row.homeTeamId, row.week).total,
          awayScore: scoreOf(row.awayTeamId, row.week).total,
        })),
      league?.tiebreaker,
    );
    await tx.insert(playoffSeeds).values(
      table.slice(0, schedule.playoffTeams).map((row, index) => ({
        leagueId,
        seed: index + 1,
        teamId: row.team.id,
      })),
    );
  }

  const seeds = await tx.select().from(playoffSeeds).where(eq(playoffSeeds.leagueId, leagueId));
  const teamOf = new Map(seeds.map((row) => [row.seed, row.teamId]));

  // Who has been knocked out so far, and who lost in the round just played.
  const out = new Set<number>();
  const justLost: number[] = [];
  for (const row of rows) {
    if (row.kind !== "playoff" || row.round === null) continue;
    const loser = decided(row, scoreOf).winner === "home" ? row.awaySeed : row.homeSeed;
    if (loser === null) continue;
    out.add(loser);
    if (row.round === closed) justLost.push(loser);
  }

  const round = closed + 1;
  const next: { high: number; low: number; kind: MatchupRow["kind"] }[] = playoffRound(
    schedule.playoffTeams,
    round,
    schedule.reseed,
    out,
  ).pairs.map((pair) => ({ ...pair, kind: "playoff" }));
  // The semifinal losers play for third while the final is played.
  if (round === rounds && justLost.length === 2) {
    const [a = 0, b = 0] = justLost;
    next.push({ high: Math.min(a, b), low: Math.max(a, b), kind: "third_place" });
  }
  if (next.length === 0) return;
  await tx.insert(matchups).values(
    next.map((pair) => {
      const home = teamOf.get(pair.high);
      const away = teamOf.get(pair.low);
      if (home === undefined || away === undefined) throw new Error("A playoff seed has no team");
      return {
        leagueId,
        week: playoffWeek(schedule, round),
        kind: pair.kind,
        round,
        homeTeamId: home,
        awayTeamId: away,
        homeSeed: pair.high,
        awaySeed: pair.low,
      };
    }),
  );
}
