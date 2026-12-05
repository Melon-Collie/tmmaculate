// The NBA's players as one league sees them: who has whom, and what each is
// worth under the league's scoring rules.
import { NBA_STAT_KEYS, type ScoringRules, type StatLine, scoreTotals } from "@tmmaculate/scoring";
import { and, eq, sql } from "drizzle-orm";
import type { LeaguePlayer } from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  playerGameStats,
  playerInjuries,
  players,
  rosterPlayers,
  teams,
} from "../db/schema.ts";
import { toPosition } from "./positions.ts";

/**
 * Each player's regular season in progress: games played, summed stats, and
 * in how many games he earned each of the league's bonuses. A bonus depends
 * on single games, so those are counted here, where the games are, with the
 * same test as `earnsBonus` in the scoring package.
 */
async function seasonTotals(tx: Db | Tx, rules: ScoringRules) {
  const stat = (key: string) => sql`(${playerGameStats.stats}->>${key})::int`;
  const sums = NBA_STAT_KEYS.map(
    (key) => sql`coalesce(sum(${stat(key)}), 0)::int as ${sql.identifier(key)}`,
  );
  const earned = rules.bonuses.map((bonus, index) => {
    const passed = sql.join(
      bonus.conditions.map(
        (condition) =>
          sql`(case when ${stat(condition.stat)} >= ${condition.atLeast}::int then 1 else 0 end)`,
      ),
      sql` + `,
    );
    return sql`(count(*) filter (where ${passed} >= ${bonus.required}::int))::int as ${sql.identifier(`bonus_${index}`)}`;
  });
  type Row = { player_id: number; games_played: number } & StatLine & Record<string, number>;
  const rows = await tx.execute<Row>(sql`
    select ${playerGameStats.playerId} as player_id,
           (count(*) filter (where not ${playerGameStats.didNotPlay}))::int as games_played,
           ${sql.join([...sums, ...earned], sql`, `)}
    from ${playerGameStats}
    join ${games} on ${games.id} = ${playerGameStats.gameId}
    where ${games.stage} = 'regular'
      and ${games.season} = (select max(${games.season}) from ${games})
    group by ${playerGameStats.playerId}
  `);
  return new Map(
    rows.map((row) => [
      row.player_id,
      {
        gamesPlayed: row.games_played,
        fantasyPoints: scoreTotals(
          row,
          rules.bonuses.map((_, index) => row[`bonus_${index}`] ?? 0),
          rules,
        ),
      },
    ]),
  );
}

/** Every player as this league sees them, unsorted. */
export async function allPlayers(
  tx: Db | Tx,
  leagueId: number,
  rules: ScoringRules,
): Promise<LeaguePlayer[]> {
  const [rows, totals] = await Promise.all([
    tx
      .select({
        id: players.id,
        name: players.fullName,
        position: players.position,
        nbaTeam: teams.abbreviation,
        injury: playerInjuries.status,
        fantasyTeamId: fantasyTeams.id,
        fantasyTeamName: fantasyTeams.name,
      })
      .from(players)
      .leftJoin(teams, eq(teams.id, players.teamId))
      .leftJoin(playerInjuries, eq(playerInjuries.playerId, players.id))
      .leftJoin(
        rosterPlayers,
        and(eq(rosterPlayers.playerId, players.id), eq(rosterPlayers.leagueId, leagueId)),
      )
      .leftJoin(fantasyTeams, eq(fantasyTeams.id, rosterPlayers.teamId)),
    seasonTotals(tx, rules),
  ]);

  return rows.map((row) => {
    const season = totals.get(row.id);
    const gamesPlayed = season?.gamesPlayed ?? 0;
    const fantasyPoints = season?.fantasyPoints ?? 0;
    return {
      id: row.id,
      name: row.name,
      position: toPosition(row.position),
      nbaTeam: row.nbaTeam,
      injury: row.injury,
      fantasyTeam:
        row.fantasyTeamId === null || row.fantasyTeamName === null
          ? null
          : { id: row.fantasyTeamId, name: row.fantasyTeamName },
      gamesPlayed,
      fantasyPoints,
      fantasyPointsPerGame:
        gamesPlayed === 0 ? null : Math.round((fantasyPoints / gamesPlayed) * 10) / 10,
    };
  });
}
