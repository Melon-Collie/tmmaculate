// A league's seasons. Each season is a league row of its own, linked to the
// one before it: starting the next season copies the league, its teams and
// the players they may keep, and turns the old league into history.
import { asc, eq, inArray, sql } from "drizzle-orm";
import type { LeagueSeason } from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import { fantasyTeams, leagues, leagueWeeks, schedules } from "../db/schema.ts";
import { roundsFor } from "./bracket.ts";
import { lastRegularWeek, playoffWeek } from "./playoffs.ts";

const EASTERN_MONTH = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
});

/**
 * The NBA season a moment belongs to, by the year it ends in. A season runs
 * from October to June; from July on, a new league is for the next one.
 */
export function seasonAt(now: Date): number {
  const [year, month] = EASTERN_MONTH.format(now).split("-").map(Number);
  if (!year || !month) throw new Error(`Cannot tell the season of ${now.toISOString()}`);
  return month >= 7 ? year + 1 : year;
}

/**
 * The week a league's schedule ends with: its last playoff round, or the last
 * week of a regular season without playoffs.
 */
export function lastWeekOf(schedule: typeof schedules.$inferSelect): string {
  return schedule.playoffTeams < 2
    ? lastRegularWeek(schedule)
    : playoffWeek(schedule, roundsFor(schedule.playoffTeams));
}

/**
 * Whether a league's schedule has weeks still to be played. A league that
 * never made a schedule has nothing left to play.
 */
export async function hasWeeksLeft(tx: Db | Tx, leagueId: number): Promise<boolean> {
  const [schedule] = await tx.select().from(schedules).where(eq(schedules.leagueId, leagueId));
  if (!schedule) return false;
  const [closed] = await tx
    .select({ week: sql<string | null>`max(${leagueWeeks.week})` })
    .from(leagueWeeks)
    .where(eq(leagueWeeks.leagueId, leagueId));
  return !closed?.week || closed.week < lastWeekOf(schedule);
}

/** The ids of every season of the league this one belongs to, itself included. */
export async function chainOf(tx: Db | Tx, leagueId: number): Promise<number[]> {
  const chain = await tx.execute<{ id: number }>(sql`
    with recursive back as (
      select id, previous_league_id from leagues where id = ${leagueId}
      union all
      select l.id, l.previous_league_id from leagues l join back on l.id = back.previous_league_id
    ), forth as (
      select id from leagues where id = ${leagueId}
      union all
      select l.id from leagues l join forth on l.previous_league_id = forth.id
    )
    select id from back union select id from forth
  `);
  return [...chain].map((row) => row.id);
}

/**
 * Every season of the league this one belongs to that the viewer has a team
 * in, earliest first.
 */
export async function seasonsOf(
  tx: Db | Tx,
  leagueId: number,
  viewerId: string,
): Promise<LeagueSeason[]> {
  const ids = await chainOf(tx, leagueId);
  if (ids.length === 0) return [];
  const mine = await tx
    .select({ leagueId: leagues.id, season: leagues.season, ownerId: fantasyTeams.ownerId })
    .from(leagues)
    .innerJoin(fantasyTeams, eq(fantasyTeams.leagueId, leagues.id))
    .where(inArray(leagues.id, ids))
    .orderBy(asc(leagues.season), asc(leagues.id));
  return mine
    .filter((row) => row.ownerId === viewerId)
    .map((row) => ({ leagueId: row.leagueId, season: row.season }));
}
