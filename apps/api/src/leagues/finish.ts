// How a season ended: every team's final place. The playoffs decide the
// places of the teams that were in them, and the regular season's table
// the rest. Next season's draft order and the league's history read it.
//
// Only closed weeks count, so a season still being played has the places
// it would end with if it stopped now.
import { and, eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { fantasyTeams, type leagues, leagueWeeks, matchups, schedules } from "../db/schema.ts";
import { roundsFor } from "./bracket.ts";
import { decided, frozenScores } from "./playoffs.ts";
import { rankTeams } from "./standings.ts";

type LeagueRow = Pick<typeof leagues.$inferSelect, "id" | "tiebreaker">;

export interface Finish {
  team: { id: number; name: string; ownerId: string; previousTeamId: number | null };
  /** 1 for the team that finished first. No two teams share a place. */
  place: number;
  /** Whether it won the last playoff game. */
  champion: boolean;
  /** The regular season, with points in hundredths. */
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
}

/**
 * The league's teams from first to last, and whether any week of it has
 * closed at all. A team's place is how far it got in the playoffs (the
 * final's winner, its loser, the winner and the loser of the game for third
 * place, then whoever went out later before whoever went out sooner), and
 * between teams that got equally far, or were not in them, the regular
 * season's table.
 */
export async function finishOf(
  tx: Db | Tx,
  league: LeagueRow,
): Promise<{ played: boolean; teams: Finish[] }> {
  const teams = await tx
    .select({
      id: fantasyTeams.id,
      name: fantasyTeams.name,
      ownerId: fantasyTeams.ownerId,
      previousTeamId: fantasyTeams.previousTeamId,
    })
    .from(fantasyTeams)
    .where(eq(fantasyTeams.leagueId, league.id));
  const closed = await tx
    .select({ week: leagueWeeks.week })
    .from(leagueWeeks)
    .where(eq(leagueWeeks.leagueId, league.id));
  const weeks = closed.map((row) => row.week);
  const rows =
    weeks.length === 0
      ? []
      : await tx
          .select()
          .from(matchups)
          .where(and(eq(matchups.leagueId, league.id), inArray(matchups.week, weeks)));
  const scoreOf = await frozenScores(tx, league.id);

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
    league.tiebreaker,
  );

  // How far each team got: the higher, the further.
  const lastRound = Math.max(0, ...rows.map((row) => row.round ?? 0));
  const reached = new Map<number, number>();
  let champion: number | null = null;
  for (const row of rows) {
    if (row.kind === "regular" || row.round === null) continue;
    const homeWon = decided(row, scoreOf).winner === "home";
    const [winner, loser] = homeWon
      ? [row.homeTeamId, row.awayTeamId]
      : [row.awayTeamId, row.homeTeamId];
    // The game for third place is played beside the final and ranks under it.
    const base = row.kind === "third_place" ? row.round * 10 - 5 : row.round * 10;
    for (const [teamId, depth] of [
      [winner, base + 1],
      [loser, base],
    ] as const) {
      reached.set(teamId, Math.max(reached.get(teamId) ?? -1, depth));
    }
    if (row.kind === "playoff" && row.round === lastRound) champion = winner;
  }
  // Before the last round has been played, the winner of an earlier one is
  // nobody's champion.
  const [schedule] = await tx.select().from(schedules).where(eq(schedules.leagueId, league.id));
  if (!schedule || lastRound < roundsFor(schedule.playoffTeams)) champion = null;

  const depth = (teamId: number) => reached.get(teamId) ?? -1;
  const ordered = table
    .map((row, index) => ({ row, index }))
    .sort((a, b) => depth(b.row.team.id) - depth(a.row.team.id) || a.index - b.index);
  return {
    played: weeks.length > 0,
    teams: ordered.map(({ row }, index) => ({
      team: row.team,
      place: index + 1,
      champion: row.team.id === champion,
      wins: row.wins,
      losses: row.losses,
      ties: row.ties,
      pointsFor: row.pointsFor,
      pointsAgainst: row.pointsAgainst,
    })),
  };
}
