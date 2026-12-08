// The NBA's players as one league sees them: who has whom, and what each is
// worth under the league's scoring rules.
import {
  earnsBonus,
  NBA_DERIVED_FROM,
  NBA_STAT_KEYS,
  type NbaDerivedKey,
  type NbaScoringKey,
  type NbaStatKey,
  type ScoringRules,
  type StatLine,
  scoreStatLine,
  scoreTotals,
} from "@tmmaculate/scoring";
import { and, asc, desc, eq, gte, max, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
  LeaguePlayer,
  PlayerDetail,
  PlayerGame,
  PlayerGameLine,
  PlayerSeason,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  leaguePlayerPositions,
  playerGameStats,
  playerInjuries,
  players,
  rosterPlayers,
  teams,
} from "../db/schema.ts";
import {
  project,
  type RookieSeason,
  rookieCurve,
  SEASON_WEIGHTS,
  type SeasonLine,
} from "./draftpicks.ts";
import { defaultPositionLabel, ownPositions, positionLabel } from "./eligibility.ts";
import { toPositions } from "./positions.ts";

/**
 * Each player's latest regular seasons, the current one and as many before it
 * as asked for: games played, summed stats, and in how many games he earned
 * each of the league's bonuses. A bonus depends on single games, so those are
 * counted here, where the games are, with the same test as `earnsBonus` in
 * the scoring package.
 */
async function seasonTotals(
  tx: Db | Tx,
  rules: ScoringRules,
  seasons: number,
  { only, rookieSeasons = false }: { only?: number | undefined; rookieSeasons?: boolean } = {},
) {
  const stat = (key: NbaStatKey) => sql`coalesce((${playerGameStats.stats}->>${key})::int, 0)`;
  /** A category of one game, stored or derived, as `statValue` works it out. */
  const value = (key: NbaScoringKey) => {
    const from = (NBA_DERIVED_FROM as Partial<typeof NBA_DERIVED_FROM>)[key as NbaDerivedKey];
    if (from) return sql`(${stat(from.plus)} - ${stat(from.minus)})`;
    return stat(key as NbaStatKey);
  };
  // Only the stored categories are summed: `scoreTotals` derives the rest.
  const sums = NBA_STAT_KEYS.map(
    (key) => sql`coalesce(sum(${stat(key)}), 0)::int as ${sql.identifier(key)}`,
  );
  const earned = rules.bonuses.map((bonus, index) => {
    const passed = sql.join(
      bonus.conditions.map((condition) =>
        "atMost" in condition
          ? sql`(case when ${value(condition.stat)} <= ${condition.atMost}::int then 1 else 0 end)`
          : sql`(case when ${value(condition.stat)} >= ${condition.atLeast}::int then 1 else 0 end)`,
      ),
      sql` + `,
    );
    // A game he sat out earns nothing, though it would pass any "at most" test.
    return sql`(count(*) filter (where not ${playerGameStats.didNotPlay} and ${passed} >= ${bonus.required}::int))::int as ${sql.identifier(`bonus_${index}`)}`;
  });
  const latest = sql`(select max(${games.season}) from ${games})`;
  type Row = {
    player_id: number;
    back: number;
    games_played: number;
    draft_pick: number | null;
  } & StatLine &
    Record<string, number>;
  // The season after a player's draft is his first. The one being played is
  // left out of those: it is the rookies in it who are waiting for a number.
  const rows = await tx.execute<Row>(sql`
    select ${playerGameStats.playerId} as player_id,
           (${latest} - ${games.season})::int as back,
           (count(*) filter (where not ${playerGameStats.didNotPlay}))::int as games_played,
           min(${players.draftPick})::int as draft_pick,
           ${sql.join([...sums, ...earned], sql`, `)}
    from ${playerGameStats}
    join ${games} on ${games.id} = ${playerGameStats.gameId}
    join ${players} on ${players.id} = ${playerGameStats.playerId}
    where ${games.stage} = 'regular'
      and ${games.season} > ${latest} - ${seasons}::int
      ${only === undefined ? sql`` : sql`and ${playerGameStats.playerId} = ${only}::int`}
      ${
        rookieSeasons
          ? sql`and ${games.season} < ${latest}
                and ${games.season} = ${players.draftYear} + 1
                and ${players.draftPick} is not null`
          : sql``
      }
    group by ${playerGameStats.playerId}, ${games.season}
  `);
  return rows.map((row) => ({
    playerId: row.player_id,
    draftPick: row.draft_pick,
    back: row.back,
    gamesPlayed: row.games_played,
    fantasyPoints: scoreTotals(
      row,
      rules.bonuses.map((_, index) => row[`bonus_${index}`] ?? 0),
      rules,
    ),
  }));
}

/**
 * A player is still a rookie, as far as a projection goes, when the season
 * after his draft is the latest one or the one before it (he sat his first
 * year out) and he has no game in an earlier season.
 */
const REDSHIRT_SEASONS = 1;

/**
 * What a rookie can be expected to score a game under these rules, by his
 * place in the NBA draft: from the first seasons of the players drafted for
 * the seasons before this one that there are games of. Null when those are
 * too few to say, as in a database with one season in it.
 */
async function rookieOutlook(tx: Db | Tx, rules: ScoringRules) {
  const seasons = await seasonTotals(tx, rules, SEASON_WEIGHTS.length, { rookieSeasons: true });
  return rookieCurve(
    seasons.flatMap((season): RookieSeason[] =>
      season.draftPick === null ? [] : [{ ...season, pick: season.draftPick }],
    ),
  );
}

/**
 * Every player as this league sees them, unsorted, or `only` the one with
 * that id. Projections take three seasons of games to work out and not one,
 * so they are only filled in when asked for.
 */
export async function allPlayers(
  tx: Db | Tx,
  leagueId: number,
  rules: ScoringRules,
  { projected = false, only }: { projected?: boolean; only?: number } = {},
): Promise<LeaguePlayer[]> {
  const [rows, lines, outlook, [latest]] = await Promise.all([
    tx
      .select({
        id: players.id,
        name: players.fullName,
        draftYear: players.draftYear,
        draftPick: players.draftPick,
        position: positionLabel,
        nbaTeam: teams.abbreviation,
        injury: playerInjuries.status,
        fantasyTeamId: fantasyTeams.id,
        fantasyTeamName: fantasyTeams.name,
        keeper: rosterPlayers.keeper,
      })
      .from(players)
      .leftJoin(leaguePlayerPositions, ownPositions(leagueId))
      .leftJoin(teams, eq(teams.id, players.teamId))
      .leftJoin(playerInjuries, eq(playerInjuries.playerId, players.id))
      .leftJoin(
        rosterPlayers,
        and(eq(rosterPlayers.playerId, players.id), eq(rosterPlayers.leagueId, leagueId)),
      )
      .leftJoin(fantasyTeams, eq(fantasyTeams.id, rosterPlayers.teamId))
      .where(only === undefined ? undefined : eq(players.id, only)),
    seasonTotals(tx, rules, projected ? SEASON_WEIGHTS.length : 1, { only }),
    projected ? rookieOutlook(tx, rules) : null,
    projected ? tx.select({ season: max(games.season) }).from(games) : [],
  ]);
  const totals = new Map<number, SeasonLine[]>();
  for (const line of lines) totals.set(line.playerId, [...(totals.get(line.playerId) ?? []), line]);
  /** His place in the NBA draft and what it is worth, while that is most of what is known of him. */
  const rookie = (row: (typeof rows)[number], seasons: readonly SeasonLine[]) => {
    const season = latest?.season ?? null;
    if (!outlook || season === null || row.draftYear === null || row.draftPick === null) {
      return undefined;
    }
    if (row.draftYear + 1 < season - REDSHIRT_SEASONS) return undefined;
    if (seasons.some((line) => line.back > 0 && line.gamesPlayed > 0)) return undefined;
    return { pick: row.draftPick, perGame: outlook(row.draftPick) };
  };

  return rows.map((row) => {
    const seasons = totals.get(row.id) ?? [];
    const season = seasons.find((line) => line.back === 0);
    const gamesPlayed = season?.gamesPlayed ?? 0;
    const fantasyPoints = season?.fantasyPoints ?? 0;
    return {
      id: row.id,
      name: row.name,
      positions: toPositions(row.position),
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
      projection: projected ? project(seasons, rookie(row, seasons)) : null,
      claimRunsAt: null,
    };
  });
}

const homeTeam = alias(teams, "home_team");
const awayTeam = alias(teams, "away_team");

const gameColumns = {
  id: games.id,
  season: games.season,
  stage: games.stage,
  status: games.status,
  day: games.gameDay,
  startsAt: games.startsAt,
  homeTeamId: games.homeTeamId,
  homeScore: games.homeScore,
  awayScore: games.awayScore,
  home: homeTeam.abbreviation,
  away: awayTeam.abbreviation,
};

/** How many of his team's next games a player's page lists. */
const UPCOMING_GAMES = 10;

/** A game as the players of one of its teams see it. */
function fromSide(
  game: {
    id: number;
    stage: PlayerGame["stage"];
    status: PlayerGame["status"];
    day: string;
    startsAt: Date;
    homeTeamId: number;
    home: string;
    away: string;
  },
  nbaTeamId: number,
): PlayerGame {
  const home = game.homeTeamId === nbaTeamId;
  return {
    id: game.id,
    day: game.day,
    startsAt: game.startsAt.toISOString(),
    opponent: home ? game.away : game.home,
    home,
    stage: game.stage,
    status: game.status,
  };
}

/**
 * One player and his games: every regular season he has a stat line in,
 * added up, the games of one season line by line, and what his NBA team
 * plays next. `season` is the one to list the games of, the latest there is
 * when left out, and `today` the game day it is. Null when there is no such
 * player.
 */
export async function playerDetail(
  tx: Db | Tx,
  leagueId: number,
  rules: ScoringRules,
  playerId: number,
  { season, today }: { season?: number | undefined; today: string },
): Promise<PlayerDetail | null> {
  const [found, [extra], lines, [latest]] = await Promise.all([
    allPlayers(tx, leagueId, rules, { projected: true, only: playerId }),
    tx
      .select({
        jersey: players.jersey,
        teamId: players.teamId,
        defaultPosition: defaultPositionLabel,
        ownPosition: leaguePlayerPositions.label,
        comment: playerInjuries.comment,
        expectedReturn: playerInjuries.expectedReturn,
      })
      .from(players)
      .leftJoin(leaguePlayerPositions, ownPositions(leagueId))
      .leftJoin(playerInjuries, eq(playerInjuries.playerId, players.id))
      .where(eq(players.id, playerId)),
    tx
      .select({
        ...gameColumns,
        teamId: playerGameStats.teamId,
        didNotPlay: playerGameStats.didNotPlay,
        minutes: playerGameStats.minutes,
        stats: playerGameStats.stats,
      })
      .from(playerGameStats)
      .innerJoin(games, eq(games.id, playerGameStats.gameId))
      .innerJoin(homeTeam, eq(homeTeam.id, games.homeTeamId))
      .innerJoin(awayTeam, eq(awayTeam.id, games.awayTeamId))
      .where(eq(playerGameStats.playerId, playerId))
      .orderBy(desc(games.startsAt), desc(games.id)),
    tx.select({ season: max(games.season) }).from(games),
  ]);
  const player = found[0];
  if (!player || !extra) return null;

  const bySeason = new Map<number, PlayerSeason & { earned: number[] }>();
  for (const line of lines) {
    if (line.stage !== "regular" || line.didNotPlay) continue;
    const sum = bySeason.get(line.season) ?? {
      season: line.season,
      gamesPlayed: 0,
      minutes: 0,
      totals: {},
      fantasyPoints: 0,
      fantasyPointsPerGame: null,
      earned: rules.bonuses.map(() => 0),
    };
    sum.gamesPlayed += 1;
    sum.minutes += line.minutes ?? 0;
    for (const key of NBA_STAT_KEYS) {
      const value = line.stats[key];
      if (value) sum.totals[key] = (sum.totals[key] ?? 0) + value;
    }
    rules.bonuses.forEach((bonus, index) => {
      if (earnsBonus(line.stats, bonus)) sum.earned[index] = (sum.earned[index] ?? 0) + 1;
    });
    bySeason.set(line.season, sum);
  }
  const seasons = [...bySeason.values()]
    .sort((a, b) => b.season - a.season)
    .map(({ earned, ...sum }): PlayerSeason => {
      // Added up the way the list of players adds a season up, so the two agree.
      const fantasyPoints = scoreTotals(sum.totals, earned, rules);
      return {
        ...sum,
        fantasyPoints,
        fantasyPointsPerGame: Math.round((fantasyPoints / sum.gamesPlayed) * 10) / 10,
      };
    });

  const shown = season ?? latest?.season ?? null;
  const logged = lines
    .filter((line) => line.season === shown)
    .map((line): PlayerGameLine => {
      const side = fromSide(line, line.teamId);
      return {
        ...side,
        teamScore: side.home ? line.homeScore : line.awayScore,
        opponentScore: side.home ? line.awayScore : line.homeScore,
        played: !line.didNotPlay,
        minutes: line.minutes,
        stats: line.stats,
        fantasyPoints: line.didNotPlay ? 0 : scoreStatLine(line.stats, rules),
      };
    });

  const { teamId } = extra;
  const upcoming =
    teamId === null
      ? []
      : await tx
          .select(gameColumns)
          .from(games)
          .innerJoin(homeTeam, eq(homeTeam.id, games.homeTeamId))
          .innerJoin(awayTeam, eq(awayTeam.id, games.awayTeamId))
          .where(
            and(
              or(eq(games.homeTeamId, teamId), eq(games.awayTeamId, teamId)),
              eq(games.status, "scheduled"),
              gte(games.gameDay, today),
            ),
          )
          .orderBy(asc(games.startsAt), asc(games.id))
          .limit(UPCOMING_GAMES);

  return {
    player,
    defaultPositions: toPositions(extra.defaultPosition),
    positionsSet: extra.ownPosition !== null,
    jersey: extra.jersey,
    injury:
      player.injury === null
        ? null
        : {
            status: player.injury,
            comment: extra.comment,
            expectedReturn: extra.expectedReturn,
          },
    seasons,
    season: shown,
    games: logged,
    upcoming: teamId === null ? [] : upcoming.map((game) => fromSide(game, teamId)),
  };
}
