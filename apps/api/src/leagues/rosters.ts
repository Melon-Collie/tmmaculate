// Players and rosters inside a league: who is on which team, and what every
// NBA player is worth under the league's scoring rules.
import { NBA_STAT_KEYS, type ScoringRules, type StatLine, scoreTotals } from "@tmmaculate/scoring";
import { and, desc, eq, sql } from "drizzle-orm";
import type {
  LeaguePlayer,
  LeaguePlayerList,
  Position,
  RosterMove,
  TeamRoster,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  leagues,
  playerGameStats,
  playerInjuries,
  players,
  rosterMoves,
  rosterPlayers,
  teams,
  users,
} from "../db/schema.ts";
import { LeagueError, lockAsMember, requireMember, type Viewer } from "./access.ts";

/**
 * The position a roster cares about, from whatever label a data source uses.
 * ESPN only says G, F or C; finer labels from another source fold into those.
 */
export function toPosition(label: string | null): Position | null {
  switch (label?.toUpperCase()) {
    case "G":
    case "PG":
    case "SG":
      return "G";
    case "F":
    case "SF":
    case "PF":
      return "F";
    case "C":
      return "C";
    default:
      return null;
  }
}

/** Lower case and without accents, so "jokic" finds "Jokić". */
const searchable = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export interface PlayerQuery {
  /** Part of a name. */
  search?: string | undefined;
  position?: Position | undefined;
  /** "available": on no team in this league. "rostered": on one. */
  availability?: "all" | "available" | "rostered" | undefined;
  sort?: "points" | "average" | "name" | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

const noSuchTeam = () => new LeagueError("not_found", "No such team in this league.");

export type RosterService = ReturnType<typeof createRosterService>;

export function createRosterService(db: Db) {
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
  async function allPlayers(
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

  const byName = (a: LeaguePlayer, b: LeaguePlayer) => a.name.localeCompare(b.name);
  const byPoints = (a: LeaguePlayer, b: LeaguePlayer) =>
    b.fantasyPoints - a.fantasyPoints || byName(a, b);
  const byAverage = (a: LeaguePlayer, b: LeaguePlayer) =>
    (b.fantasyPointsPerGame ?? Number.NEGATIVE_INFINITY) -
      (a.fantasyPointsPerGame ?? Number.NEGATIVE_INFINITY) || byName(a, b);

  async function rosterOf(tx: Db | Tx, leagueId: number, teamId: number): Promise<TeamRoster> {
    const [team] = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
        rosterSize: leagues.rosterSize,
        rules: leagues.scoringRules,
      })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .innerJoin(leagues, eq(leagues.id, fantasyTeams.leagueId))
      .where(and(eq(fantasyTeams.id, teamId), eq(fantasyTeams.leagueId, leagueId)));
    if (!team) throw noSuchTeam();
    const everyone = await allPlayers(tx, leagueId, team.rules);
    return {
      id: team.id,
      leagueId,
      name: team.name,
      owner: { id: team.ownerId, name: team.ownerName },
      rosterSize: team.rosterSize,
      players: everyone.filter((player) => player.fantasyTeam?.id === teamId).sort(byPoints),
    };
  }

  /**
   * Locks the league and checks that the viewer may change this team's
   * roster: it is their own, or they are the commissioner.
   */
  async function lockTeam(tx: Tx, leagueId: number, teamId: number, viewer: Viewer) {
    const { league, teams: leagueTeams, isCommissioner } = await lockAsMember(tx, leagueId, viewer);
    const team = leagueTeams.find((candidate) => candidate.id === teamId);
    if (!team) throw noSuchTeam();
    const own = team.ownerId === viewer.id;
    if (!own && !isCommissioner) {
      throw new LeagueError(
        "forbidden",
        "Only its owner or the commissioner can change a team's roster.",
      );
    }
    return { league, team, byCommissioner: !own };
  }

  return {
    /** The NBA's players as the league sees them: who has whom, and their fantasy points. */
    async players(
      viewer: Viewer,
      leagueId: number,
      query: PlayerQuery = {},
    ): Promise<LeaguePlayerList> {
      const { league } = await requireMember(db, leagueId, viewer);
      const { availability = "all", sort = "points", limit = 50, offset = 0 } = query;
      const search = query.search ? searchable(query.search.trim()) : "";

      const matching = (await allPlayers(db, leagueId, league.scoringRules)).filter(
        (player) =>
          (search === "" || searchable(player.name).includes(search)) &&
          (query.position === undefined || player.position === query.position) &&
          (availability === "all" ||
            (availability === "available") === (player.fantasyTeam === null)),
      );
      matching.sort(sort === "name" ? byName : sort === "average" ? byAverage : byPoints);
      return { players: matching.slice(offset, offset + limit), total: matching.length };
    },

    /** One team and its roster, for anyone in the league. */
    async team(viewer: Viewer, leagueId: number, teamId: number): Promise<TeamRoster> {
      await requireMember(db, leagueId, viewer);
      return rosterOf(db, leagueId, teamId);
    },

    /**
     * Puts a free agent on a team: first come, first served. The team's owner
     * does it, or the commissioner for any team.
     */
    async add(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      playerId: number,
    ): Promise<TeamRoster> {
      return db.transaction(async (tx) => {
        const { league, team, byCommissioner } = await lockTeam(tx, leagueId, teamId, viewer);

        const [player] = await tx
          .select({ name: players.fullName })
          .from(players)
          .where(eq(players.id, playerId));
        if (!player) throw new LeagueError("not_found", "No such player.");

        const roster = await tx
          .select({ teamId: rosterPlayers.teamId, playerId: rosterPlayers.playerId })
          .from(rosterPlayers)
          .where(eq(rosterPlayers.leagueId, leagueId));
        const holder = roster.find((row) => row.playerId === playerId);
        if (holder) {
          const [other] = await tx
            .select({ name: fantasyTeams.name })
            .from(fantasyTeams)
            .where(eq(fantasyTeams.id, holder.teamId));
          throw new LeagueError(
            "conflict",
            holder.teamId === teamId
              ? `${player.name} is already on this team.`
              : `${player.name} is already on ${other?.name ?? "another team"}.`,
          );
        }
        const held = roster.filter((row) => row.teamId === teamId).length;
        if (held >= league.rosterSize) {
          throw new LeagueError(
            "conflict",
            `${team.name} has ${held} players, the most this league allows. Drop one first.`,
          );
        }

        await tx.insert(rosterPlayers).values({ leagueId, teamId, playerId });
        await tx.insert(rosterMoves).values({
          leagueId,
          teamId,
          teamName: team.name,
          playerId,
          kind: "add",
          actorId: viewer.id,
          byCommissioner,
        });
        return rosterOf(tx, leagueId, teamId);
      });
    },

    /** Releases a player from a team, making him a free agent again. */
    async drop(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      playerId: number,
    ): Promise<TeamRoster> {
      return db.transaction(async (tx) => {
        const { team, byCommissioner } = await lockTeam(tx, leagueId, teamId, viewer);
        const dropped = await tx
          .delete(rosterPlayers)
          .where(
            and(
              eq(rosterPlayers.leagueId, leagueId),
              eq(rosterPlayers.teamId, teamId),
              eq(rosterPlayers.playerId, playerId),
            ),
          )
          .returning({ playerId: rosterPlayers.playerId });
        if (dropped.length === 0) {
          throw new LeagueError("not_found", "That player is not on this team.");
        }
        await tx.insert(rosterMoves).values({
          leagueId,
          teamId,
          teamName: team.name,
          playerId,
          kind: "drop",
          actorId: viewer.id,
          byCommissioner,
        });
        return rosterOf(tx, leagueId, teamId);
      });
    },

    /** The league's latest adds and drops, newest first. */
    async moves(viewer: Viewer, leagueId: number, limit = 20): Promise<RosterMove[]> {
      await requireMember(db, leagueId, viewer);
      const rows = await db
        .select({
          id: rosterMoves.id,
          kind: rosterMoves.kind,
          teamName: rosterMoves.teamName,
          playerId: players.id,
          playerName: players.fullName,
          byCommissioner: rosterMoves.byCommissioner,
          at: rosterMoves.createdAt,
        })
        .from(rosterMoves)
        .innerJoin(players, eq(players.id, rosterMoves.playerId))
        .where(eq(rosterMoves.leagueId, leagueId))
        .orderBy(desc(rosterMoves.id))
        .limit(limit);
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        teamName: row.teamName,
        player: { id: row.playerId, name: row.playerName },
        byCommissioner: row.byCommissioner,
        at: row.at.toISOString(),
      }));
    },
  };
}
