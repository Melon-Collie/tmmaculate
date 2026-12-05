// The standings table as plain math. Points are in hundredths throughout.

export interface GameResult {
  homeTeamId: number;
  awayTeamId: number;
  homeScore: number;
  awayScore: number;
}

export interface Record<T> {
  /** 1 for the top team. Teams level on record and points share a rank. */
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
 * a tie as half a win, then by points scored, then by name so that the order
 * is always the same. A team yet to play sits in the middle, between a win
 * and a loss.
 */
export function rankTeams<T extends { id: number; name: string }>(
  teams: readonly T[],
  results: readonly GameResult[],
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
  const byRecord = (a: Row, b: Row) =>
    halves(b) * twice(a) - halves(a) * twice(b) || b.pointsFor - a.pointsFor;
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
