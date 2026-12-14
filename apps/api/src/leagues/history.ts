// A league's history: how each of its seasons ended, what every person in
// it has done over all of them, and the most a team ever scored in a week.
// It reads what finish.ts works out for each season of the chain.
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { LeagueHistory } from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import { fantasyTeams, leagues, lineupLocks, users } from "../db/schema.ts";
import { finishOf } from "./finish.ts";
import { chainOf } from "./seasons.ts";

/** Every season of the league this one belongs to, the newest first. */
export async function historyOf(tx: Db | Tx, leagueId: number): Promise<LeagueHistory> {
  const ids = await chainOf(tx, leagueId);
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select()
          .from(leagues)
          .where(inArray(leagues.id, ids))
          .orderBy(desc(leagues.season), desc(leagues.id));
  const people = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(fantasyTeams, eq(fantasyTeams.ownerId, users.id))
    .where(inArray(fantasyTeams.leagueId, ids));
  const nameOf = new Map(people.map((row) => [row.id, row.name]));
  const owner = (id: string) => ({ id, name: nameOf.get(id) ?? "Someone" });

  const seasons: LeagueHistory["seasons"] = [];
  const totals = new Map<string, LeagueHistory["owners"][number]>();
  for (const league of rows) {
    const finish = await finishOf(tx, league);
    const over = league.endedAt !== null;
    seasons.push({
      leagueId: league.id,
      season: league.season,
      over,
      teams: finish.played
        ? finish.teams.map((row) => ({
            place: row.place,
            champion: row.champion,
            team: { id: row.team.id, name: row.team.name, owner: owner(row.team.ownerId) },
            wins: row.wins,
            losses: row.losses,
            ties: row.ties,
            pointsFor: row.pointsFor / 100,
          }))
        : [],
    });
    for (const row of finish.played ? finish.teams : []) {
      const sum = totals.get(row.team.ownerId) ?? {
        owner: owner(row.team.ownerId),
        seasons: 0,
        championships: 0,
        wins: 0,
        losses: 0,
        ties: 0,
        pointsFor: 0,
      };
      sum.seasons += 1;
      sum.championships += row.champion ? 1 : 0;
      sum.wins += row.wins;
      sum.losses += row.losses;
      sum.ties += row.ties;
      sum.pointsFor += row.pointsFor / 100;
      totals.set(row.team.ownerId, sum);
    }
  }

  // Written with the tables' names: both have a league_id and an id.
  const total = sql<number>`sum(${lineupLocks.points})::int`;
  const [best] =
    ids.length === 0
      ? []
      : await tx
          .select({
            leagueId: lineupLocks.leagueId,
            week: lineupLocks.week,
            teamId: fantasyTeams.id,
            name: fantasyTeams.name,
            ownerId: fantasyTeams.ownerId,
            total,
          })
          .from(lineupLocks)
          .innerJoin(fantasyTeams, eq(fantasyTeams.id, lineupLocks.teamId))
          .where(and(inArray(lineupLocks.leagueId, ids), isNotNull(lineupLocks.points)))
          .groupBy(lineupLocks.leagueId, lineupLocks.week, fantasyTeams.id)
          .orderBy(desc(total), lineupLocks.week, fantasyTeams.id)
          .limit(1);
  const bestSeason = rows.find((league) => league.id === best?.leagueId)?.season;

  // Titles first, then wins with a tie as half of one, then points.
  const value = (row: LeagueHistory["owners"][number]) => 2 * row.wins + row.ties;
  return {
    seasons,
    owners: [...totals.values()].sort(
      (a, b) =>
        b.championships - a.championships ||
        value(b) - value(a) ||
        b.pointsFor - a.pointsFor ||
        a.owner.name.localeCompare(b.owner.name),
    ),
    bestWeek:
      best && bestSeason !== undefined && best.total > 0
        ? {
            season: bestSeason,
            week: best.week,
            team: { id: best.teamId, name: best.name, owner: owner(best.ownerId) },
            points: best.total / 100,
          }
        : null,
  };
}
