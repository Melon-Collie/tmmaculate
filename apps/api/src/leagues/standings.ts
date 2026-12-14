// The standings table as plain math. Points are in hundredths throughout.
import type { Tiebreaker } from "../contract.ts";

export interface GameResult {
  homeTeamId: number;
  awayTeamId: number;
  homeScore: number;
  awayScore: number;
}

export interface Record<T> {
  /** 1 for the top team. Teams level on everything that is compared share a rank. */
  rank: number;
  team: T;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
}

/**
 * Ranks teams by the games given. Best first: by the share of games won with
 * a tie as half a win, then by the league's tiebreaker, then by points
 * scored, then by name so that the order is always the same. A team yet to
 * play sits in the middle, between a win and a loss.
 *
 * Head to head compares the teams that are level with each other all at
 * once: each one's share of the games won among just those teams. Teams of
 * the group that have not met are level on it.
 */
export function rankTeams<T extends { id: number; name: string }>(
  teams: readonly T[],
  results: readonly GameResult[],
  tiebreaker: Tiebreaker = "points",
): Record<T>[] {
  const rows = new Map(
    teams.map((team) => [
      team.id,
      { team, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 },
    ]),
  );
  for (const result of results) {
    const home = rows.get(result.homeTeamId);
    const away = rows.get(result.awayTeamId);
    if (!home || !away) continue;
    home.pointsFor += result.homeScore;
    home.pointsAgainst += result.awayScore;
    away.pointsFor += result.awayScore;
    away.pointsAgainst += result.homeScore;
    if (result.homeScore === result.awayScore) {
      home.ties += 1;
      away.ties += 1;
    } else {
      const [winner, loser] = result.homeScore > result.awayScore ? [home, away] : [away, home];
      winner.wins += 1;
      loser.losses += 1;
    }
  }

  // Compared in whole numbers: twice the wins plus the ties, over twice the games.
  type Row = Omit<Record<T>, "rank">;
  const games = (row: Row) => row.wins + row.losses + row.ties;
  const halves = (row: Row) => (games(row) === 0 ? 1 : 2 * row.wins + row.ties);
  const twice = (row: Row) => 2 * Math.max(games(row), 1);
  const byShare = (a: Row, b: Row) => halves(b) * twice(a) - halves(a) * twice(b);

  // Each team's record against the teams it is level with, as a row of its own.
  const among = new Map<number, Row>();
  if (tiebreaker === "head_to_head") {
    const all = [...rows.values()];
    for (const row of all) {
      const level = new Set(
        all.filter((other) => byShare(row, other) === 0).map((other) => other.team.id),
      );
      const mini = { ...row, wins: 0, losses: 0, ties: 0 };
      for (const result of results) {
        const home = result.homeTeamId === row.team.id;
        const other = home ? result.awayTeamId : result.homeTeamId;
        if ((!home && result.awayTeamId !== row.team.id) || !level.has(other)) continue;
        const lead = (result.homeScore - result.awayScore) * (home ? 1 : -1);
        if (lead > 0) mini.wins += 1;
        else if (lead < 0) mini.losses += 1;
        else mini.ties += 1;
      }
      among.set(row.team.id, mini);
    }
  }
  const byMeetings = (a: Row, b: Row) => {
    const mine = among.get(a.team.id);
    const theirs = among.get(b.team.id);
    return mine && theirs ? byShare(mine, theirs) : 0;
  };

  const byRecord = (a: Row, b: Row) =>
    byShare(a, b) || byMeetings(a, b) || b.pointsFor - a.pointsFor;
  const sorted = [...rows.values()].sort(
    (a, b) => byRecord(a, b) || a.team.name.localeCompare(b.team.name),
  );

  const ranked: Record<T>[] = [];
  sorted.forEach((row, index) => {
    const above = sorted[index - 1];
    const level = above !== undefined && byRecord(above, row) === 0;
    ranked.push({ ...row, rank: level ? (ranked[index - 1]?.rank ?? index + 1) : index + 1 });
  });
  return ranked;
}
