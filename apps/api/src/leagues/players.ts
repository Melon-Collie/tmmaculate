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
import { project, SEASON_WEIGHTS, type SeasonLine } from "./draftpicks.ts";
import { toPosition } from "./positions.ts";

/**
 * Each player's latest regular seasons, the current one and as many before it
 * as asked for: games played, summed stats, and in how many games he earned
 * each of the league's bonuses. A bonus depends on single games, so those are
 * counted here, where the games are, with the same test as `earnsBonus` in
 * the scoring package.
 */
async function seasonTotals(tx: Db | Tx, rules: ScoringRules, seasons: number) {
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
  const latest = sql`(select max(${games.season}) from ${games})`;
  type Row = { player_id: number; back: number; games_played: number } & StatLine &
    Record<string, number>;
  const rows = await tx.execute<Row>(sql`
    select ${playerGameStats.playerId} as player_id,
           (${latest} - ${games.season})::int as back,
           (count(*) filter (where not ${playerGameStats.didNotPlay}))::int as games_played,
           ${sql.join([...sums, ...earned], sql`, `)}
    from ${playerGameStats}
    join ${games} on ${games.id} = ${playerGameStats.gameId}
    where ${games.stage} = 'regular'
      and ${games.season} > ${latest} - ${seasons}::int
    group by ${playerGameStats.playerId}, ${games.season}
  `);
  const byPlayer = new Map<number, SeasonLine[]>();
  for (const row of rows) {
    const lines = byPlayer.get(row.player_id) ?? [];
    lines.push({
      back: row.back,
      gamesPlayed: row.games_played,
      fantasyPoints: scoreTotals(
        row,
        rules.bonuses.map((_, index) => row[`bonus_${index}`] ?? 0),
        rules,
      ),
    });
    byPlayer.set(row.player_id, lines);
  }
  return byPlayer;
}

/**
 * Every player as this league sees them, unsorted. Projections take three
 * seasons of games to work out and not one, so they are only filled in when
 * asked for.
 */
export async function allPlayers(
  tx: Db | Tx,
  leagueId: number,
  rules: ScoringRules,
  { projected = false } = {},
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
        keeper: rosterPlayers.keeper,
      })
      .from(players)
      .leftJoin(teams, eq(teams.id, players.teamId))
      .leftJoin(playerInjuries, eq(playerInjuries.playerId, players.id))
      .leftJoin(
        rosterPlayers,
        and(eq(rosterPlayers.playerId, players.id), eq(rosterPlayers.leagueId, leagueId)),
      )
      .leftJoin(fantasyTeams, eq(fantasyTeams.id, rosterPlayers.teamId)),
    seasonTotals(tx, rules, projected ? SEASON_WEIGHTS.length : 1),
  ]);

  return rows.map((row) => {
    const seasons = totals.get(row.id) ?? [];
    const season = seasons.find((line) => line.back === 0);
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
      keeper: row.keeper ?? false,
      gamesPlayed,
      fantasyPoints,
      fantasyPointsPerGame:
        gamesPlayed === 0 ? null : Math.round((fantasyPoints / gamesPlayed) * 10) / 10,
      projection: projected ? project(seasons) : null,
      claimRunsAt: null,
    };
  });
}
