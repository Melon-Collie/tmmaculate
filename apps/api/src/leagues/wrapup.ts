// A week's wrap-up: who had the best week in the league and who the worst,
// and who managed their team well and who badly.
//
// The first two are the week's scores. How a team was managed is what it
// scored against the most it could have: the best lineup there was among the
// games its players had that week, picked with the week already over. That
// has to be worked out when the week closes (`weighWeek`), because rosters
// change afterwards, and it is written down next to the frozen scores. The
// wrap-up itself is read from the two (`calledOut`).
import { type ScoringRules, scoreStatLine } from "@tmmaculate/scoring";
import { and, between, eq, inArray } from "drizzle-orm";
import type { Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  leaguePlayerPositions,
  type leagues,
  lineupLocks,
  playerGameStats,
  players,
  teamWeeks,
} from "../db/schema.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { fillOpenSlots, toPositions } from "./positions.ts";
import { lastDayOf } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;

/** A player on a roster as the week closes. */
export interface Rostered {
  teamId: number;
  playerId: number;
  acquiredAt: Date;
  position: string | null;
}

/**
 * Writes down the most every team could have scored in the week that is
 * closing. Its lineups must be final and their points frozen. Says whether
 * the week is worth a wrap-up: two teams or more, and a game in a lineup.
 *
 * A team could have had any one game of the week from each player on its
 * roster now, if he was on the team for it, and the game it did lock from a
 * player who has left since.
 */
export async function weighWeek(
  tx: Tx,
  league: LeagueRow,
  week: string,
  roster: readonly Rostered[],
): Promise<boolean> {
  const rules = league.scoringRules as ScoringRules;
  const [teams, locks] = await Promise.all([
    tx
      .select({ id: fantasyTeams.id })
      .from(fantasyTeams)
      .where(eq(fantasyTeams.leagueId, league.id)),
    tx
      .select({
        teamId: lineupLocks.teamId,
        playerId: lineupLocks.playerId,
        points: lineupLocks.points,
      })
      .from(lineupLocks)
      .where(and(eq(lineupLocks.leagueId, league.id), eq(lineupLocks.week, week))),
  ]);
  if (teams.length < 2 || locks.length === 0) return false;

  const onRoster = new Set(roster.map((row) => row.playerId));
  const gone = [...new Set(locks.map((lock) => lock.playerId))].filter((id) => !onRoster.has(id));
  const [lines, left] = await Promise.all([
    roster.length === 0
      ? []
      : tx
          .select({
            playerId: playerGameStats.playerId,
            startsAt: games.startsAt,
            stats: playerGameStats.stats,
          })
          .from(playerGameStats)
          .innerJoin(games, eq(games.id, playerGameStats.gameId))
          .where(
            and(
              eq(games.stage, "regular"),
              eq(games.status, "final"),
              between(games.gameDay, week, lastDayOf(week)),
              eq(playerGameStats.didNotPlay, false),
              inArray(
                playerGameStats.playerId,
                roster.map((row) => row.playerId),
              ),
            ),
          ),
    gone.length === 0
      ? []
      : tx
          .select({ playerId: players.id, position: positionLabel })
          .from(players)
          .leftJoin(leaguePlayerPositions, ownPositions(league.id))
          .where(inArray(players.id, gone)),
  ]);
  // In hundredths, as the frozen scores are.
  const played = lines.map((line) => ({
    playerId: line.playerId,
    startsAt: line.startsAt,
    points: Math.round(scoreStatLine(line.stats, rules) * 100),
  }));

  const rows = teams.map((team) => {
    const mine = locks.filter((lock) => lock.teamId === team.id);
    const lockedOf = new Map(mine.map((lock) => [lock.playerId, lock.points ?? 0]));
    const score = mine.reduce((sum, lock) => sum + (lock.points ?? 0), 0);
    const here = roster.filter((row) => row.teamId === team.id);
    const candidates = [
      ...here.map((row) => {
        // Only a game he was on this team for could have been locked.
        const best = played
          .filter((game) => game.playerId === row.playerId && game.startsAt >= row.acquiredAt)
          .reduce((most, game) => Math.max(most, game.points), 0);
        return {
          id: row.playerId,
          positions: toPositions(row.position),
          // He was dropped and came back: the game locked before he went still counts.
          points: Math.max(best, lockedOf.get(row.playerId) ?? 0),
        };
      }),
      ...mine
        .filter((lock) => !here.some((row) => row.playerId === lock.playerId))
        .map((lock) => ({
          id: lock.playerId,
          positions: toPositions(
            left.find((player) => player.playerId === lock.playerId)?.position ?? null,
          ),
          points: lock.points ?? 0,
        })),
    ];
    const best = fillOpenSlots(league.lineupSlots, candidates).map(({ candidate }) => candidate);
    const possible = best.reduce((sum, candidate) => sum + candidate.points, 0);
    // The one he got the least out of, of those the best lineup had.
    const missed = best
      .map((candidate) => ({ ...candidate, locked: lockedOf.get(candidate.id) ?? null }))
      .filter((candidate) => candidate.points > (candidate.locked ?? 0))
      .sort((a, b) => b.points - (b.locked ?? 0) - (a.points - (a.locked ?? 0)) || a.id - b.id)[0];
    // A lineup locked before a position was changed can beat the best one that fits now.
    const short = possible > score ? missed : undefined;
    return {
      leagueId: league.id,
      teamId: team.id,
      week,
      possible: Math.max(possible, score),
      missedPlayerId: short?.id ?? null,
      missedPoints: short?.points ?? null,
      missedLocked: short?.locked ?? null,
    };
  });
  await tx.insert(teamWeeks).values(rows);
  return true;
}

/** A team's week, as far as the wrap-up goes. Points in any one unit. */
export interface WeighedTeam {
  id: number;
  score: number;
  possible: number;
}

/**
 * The four teams a wrap-up names, by id. The best and worst weeks are the
 * highest and lowest scores. The best managed team left the fewest points
 * unused, of what it could have scored, and the worst managed the most; a
 * team that could have scored nothing was not managed at all. Null where
 * there is nobody to tell apart: fewer than two teams, or all of them level.
 */
export function calledOut(teams: readonly WeighedTeam[]): {
  best: number | null;
  worst: number | null;
  bestManaged: number | null;
  worstManaged: number | null;
} {
  const byScore = [...teams].sort((a, b) => b.score - a.score || a.id - b.id);
  const [top, bottom] = [byScore[0], byScore.at(-1)];
  const apart = top !== undefined && bottom !== undefined && top.score > bottom.score;
  const unused = (team: WeighedTeam) => team.possible - team.score;
  // Level on points unused, the one who scored more made more of the week.
  const byUnused = teams
    .filter((team) => team.possible > 0)
    .sort((a, b) => unused(a) - unused(b) || b.score - a.score || a.id - b.id);
  const [tidiest, loosest] = [byUnused[0], byUnused.at(-1)];
  const managed =
    tidiest !== undefined && loosest !== undefined && unused(tidiest) < unused(loosest);
  return {
    best: apart ? top.id : null,
    worst: apart ? bottom.id : null,
    bestManaged: managed ? tidiest.id : null,
    worstManaged: managed ? loosest.id : null,
  };
}
