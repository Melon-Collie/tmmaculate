// Matchups: who plays whom each week, and the standings that follow.
//
// The commissioner makes the schedule once the league's teams are in. From
// then on teams can neither join nor leave, since either would break it. A
// matchup has no score of its own: each side's score is its lineup's points
// for the week, which are frozen when the week closes (see closing.ts).
import { randomInt } from "node:crypto";
import { and, asc, eq, isNotNull, min, sql } from "drizzle-orm";
import type {
  LeagueSchedule,
  LeagueStandings,
  MatchupDetail,
  NewSchedule,
  ScheduleWeek,
  Standing,
  WeekState,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import { fantasyTeams, type leagues, lineupLocks, matchups, users } from "../db/schema.ts";
import { LeagueError, lockAsCommissioner, requireMember, type Viewer } from "./access.ts";
import { closeDueWeeks, settle } from "./closing.ts";
import { locksOf, slotsOf, sumOf } from "./lineups.ts";
import { roundRobin } from "./schedule.ts";
import { addDays, closesAt, currentWeek, lastDayOf } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;

export const MAX_SCHEDULE_WEEKS = 30;
/** A season cannot be scheduled to start further ahead than this. */
const MAX_WEEKS_AHEAD = 52;

/** Whether the league's matchups have been made. */
export async function hasSchedule(tx: Db | Tx, leagueId: number): Promise<boolean> {
  const [row] = await tx
    .select({ id: matchups.id })
    .from(matchups)
    .where(eq(matchups.leagueId, leagueId))
    .limit(1);
  return row !== undefined;
}

function stateOf(week: string, at: Date): WeekState {
  if (at >= closesAt(week)) return "final";
  return week <= currentWeek(at) ? "open" : "upcoming";
}

function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

const noSuchMatchup = () => new LeagueError("not_found", "No such matchup in this league.");

export type MatchupService = ReturnType<typeof createMatchupService>;

export function createMatchupService(db: Db, now: () => Date = () => new Date()) {
  async function teamsOf(tx: Db | Tx, leagueId: number) {
    const rows = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
      })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .where(eq(fantasyTeams.leagueId, leagueId))
      .orderBy(asc(fantasyTeams.id));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      owner: { id: row.ownerId, name: row.ownerName },
    }));
  }

  const pairingsOf = (tx: Db | Tx, leagueId: number) =>
    tx
      .select({
        id: matchups.id,
        week: matchups.week,
        homeTeamId: matchups.homeTeamId,
        awayTeamId: matchups.awayTeamId,
      })
      .from(matchups)
      .where(eq(matchups.leagueId, leagueId))
      .orderBy(asc(matchups.week), asc(matchups.id));

  /**
   * Looks up a team's score for a week, in hundredths: the frozen points of
   * closed weeks, and the open week's locks scored as they stand. The league
   * must be settled first.
   */
  async function scoresOf(tx: Db | Tx, league: LeagueRow, at: Date) {
    const frozen = await tx
      .select({
        teamId: lineupLocks.teamId,
        week: lineupLocks.week,
        points: sql<number>`sum(${lineupLocks.points})::int`,
      })
      .from(lineupLocks)
      .where(and(eq(lineupLocks.leagueId, league.id), isNotNull(lineupLocks.points)))
      .groupBy(lineupLocks.teamId, lineupLocks.week);
    const scores = new Map(frozen.map((row) => [`${row.teamId}:${row.week}`, row.points]));

    const open = currentWeek(at);
    for (const { teamId, lock } of await locksOf(tx, league, open)) {
      const key = `${teamId}:${open}`;
      scores.set(key, (scores.get(key) ?? 0) + Math.round(lock.fantasyPoints * 100));
    }
    return (teamId: number, week: string) => scores.get(`${teamId}:${week}`) ?? 0;
  }

  async function scheduleOf(tx: Db | Tx, league: LeagueRow, viewer: Viewer) {
    const at = now();
    const [teams, pairings, scoreOf] = await Promise.all([
      teamsOf(tx, league.id),
      pairingsOf(tx, league.id),
      scoresOf(tx, league, at),
    ]);
    const nameOf = new Map(teams.map((team) => [team.id, team.name]));
    const starts = [...new Set(pairings.map((pairing) => pairing.week))];

    const weeks = starts.map((start, index): ScheduleWeek => {
      const state = stateOf(start, at);
      const mine = pairings.filter((pairing) => pairing.week === start);
      const side = (teamId: number) => ({
        team: { id: teamId, name: nameOf.get(teamId) ?? "" },
        score: state === "upcoming" ? null : scoreOf(teamId, start) / 100,
      });
      const playing = new Set(mine.flatMap((pairing) => [pairing.homeTeamId, pairing.awayTeamId]));
      return {
        number: index + 1,
        start,
        end: lastDayOf(start),
        state,
        matchups: mine.map((pairing) => ({
          id: pairing.id,
          home: side(pairing.homeTeamId),
          away: side(pairing.awayTeamId),
        })),
        byes: teams
          .filter((team) => !playing.has(team.id))
          .map((team) => ({ id: team.id, name: team.name })),
      };
    });

    const first = starts[0];
    return {
      weeks,
      currentWeek: currentWeek(at),
      canEdit: league.commissionerId === viewer.id,
      canDiscard: first !== undefined && at < closesAt(first),
    } satisfies LeagueSchedule;
  }

  return {
    /** The season's weeks with their matchups, for anyone in the league. */
    async schedule(viewer: Viewer, leagueId: number): Promise<LeagueSchedule> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return scheduleOf(db, league, viewer);
    },

    /**
     * Commissioner only. Pairs the league's teams for a number of weeks: a
     * round robin in a random order, repeated with the sides swapped when the
     * season is longer than one round.
     */
    async createSchedule(
      viewer: Viewer,
      leagueId: number,
      input: NewSchedule,
    ): Promise<LeagueSchedule> {
      return db.transaction(async (tx) => {
        const { league, teams } = await lockAsCommissioner(tx, leagueId, viewer);
        const at = now();
        await closeDueWeeks(tx, league, at);
        if (await hasSchedule(tx, leagueId)) {
          throw new LeagueError(
            "conflict",
            "This league already has a schedule. Discard it before making a new one.",
          );
        }
        if (teams.length < 2) {
          throw new LeagueError("conflict", "A schedule needs at least two teams.");
        }
        const open = currentWeek(at);
        if (input.firstWeek < open) {
          throw new LeagueError(
            "conflict",
            "That week is over. Start with this week or a later one.",
          );
        }
        if (input.firstWeek > addDays(open, MAX_WEEKS_AHEAD * 7)) {
          throw new LeagueError("conflict", "A season cannot start more than a year from now.");
        }

        const order = shuffled(teams.map((team) => team.id).sort((a, b) => a - b));
        const rows = roundRobin(order, input.weeks).flatMap((pairings, index) =>
          pairings.map((pairing) => ({
            leagueId,
            week: addDays(input.firstWeek, index * 7),
            homeTeamId: pairing.home,
            awayTeamId: pairing.away,
          })),
        );
        await tx.insert(matchups).values(rows);
        return scheduleOf(tx, league, viewer);
      });
    },

    /**
     * Commissioner only, and only until the season's first week closes: after
     * that there are results the schedule belongs to.
     */
    async discardSchedule(viewer: Viewer, leagueId: number): Promise<void> {
      await db.transaction(async (tx) => {
        const { league } = await lockAsCommissioner(tx, leagueId, viewer);
        const at = now();
        await closeDueWeeks(tx, league, at);
        const [first] = await tx
          .select({ week: min(matchups.week) })
          .from(matchups)
          .where(eq(matchups.leagueId, leagueId));
        if (!first?.week) throw new LeagueError("conflict", "This league has no schedule.");
        if (at >= closesAt(first.week)) {
          throw new LeagueError(
            "conflict",
            "The season's first week has closed, so its schedule can no longer be discarded.",
          );
        }
        await tx.delete(matchups).where(eq(matchups.leagueId, leagueId));
      });
    },

    /** One matchup with both lineups, for anyone in the league. */
    async matchup(viewer: Viewer, leagueId: number, matchupId: number): Promise<MatchupDetail> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const at = now();
      const [teams, pairings] = await Promise.all([
        teamsOf(db, leagueId),
        pairingsOf(db, leagueId),
      ]);
      const pairing = pairings.find((candidate) => candidate.id === matchupId);
      if (!pairing) throw noSuchMatchup();
      const starts = [...new Set(pairings.map((candidate) => candidate.week))];
      const locks = await locksOf(db, league, pairing.week);

      const side = (teamId: number) => {
        const team = teams.find((candidate) => candidate.id === teamId);
        if (!team) throw noSuchMatchup();
        const mine = locks.filter((lock) => lock.teamId === teamId);
        return {
          team,
          total: sumOf(mine.map(({ lock }) => lock.fantasyPoints)),
          slots: slotsOf(league, mine),
        };
      };
      return {
        id: pairing.id,
        leagueId,
        number: starts.indexOf(pairing.week) + 1,
        week: {
          start: pairing.week,
          end: lastDayOf(pairing.week),
          closesAt: closesAt(pairing.week).toISOString(),
        },
        state: stateOf(pairing.week, at),
        home: side(pairing.homeTeamId),
        away: side(pairing.awayTeamId),
      };
    },

    /** The table after the weeks that have closed, for anyone in the league. */
    async standings(viewer: Viewer, leagueId: number): Promise<LeagueStandings> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const at = now();
      const [teams, pairings, scoreOf] = await Promise.all([
        teamsOf(db, leagueId),
        pairingsOf(db, leagueId),
        scoresOf(db, league, at),
      ]);

      const rows = new Map(
        teams.map((team) => [
          team.id,
          { team, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 },
        ]),
      );
      const starts = [...new Set(pairings.map((pairing) => pairing.week))];
      const played = starts.filter((week) => stateOf(week, at) === "final");
      for (const pairing of pairings) {
        if (!played.includes(pairing.week)) continue;
        const home = rows.get(pairing.homeTeamId);
        const away = rows.get(pairing.awayTeamId);
        if (!home || !away) continue;
        const homeScore = scoreOf(pairing.homeTeamId, pairing.week);
        const awayScore = scoreOf(pairing.awayTeamId, pairing.week);
        home.pointsFor += homeScore;
        home.pointsAgainst += awayScore;
        away.pointsFor += awayScore;
        away.pointsAgainst += homeScore;
        if (homeScore === awayScore) {
          home.ties += 1;
          away.ties += 1;
        } else {
          const [winner, loser] = homeScore > awayScore ? [home, away] : [away, home];
          winner.wins += 1;
          loser.losses += 1;
        }
      }

      // By the share of games won, a tie counting as half a win. Compared in
      // whole numbers: twice the wins plus the ties, over twice the games. A
      // team yet to play sits in the middle, between a win and a loss.
      type Row = typeof rows extends Map<number, infer R> ? R : never;
      const games = (row: Row) => row.wins + row.losses + row.ties;
      const halves = (row: Row) => (games(row) === 0 ? 1 : 2 * row.wins + row.ties);
      const twice = (row: Row) => 2 * Math.max(games(row), 1);
      const byRecord = (a: Row, b: Row) =>
        halves(b) * twice(a) - halves(a) * twice(b) || b.pointsFor - a.pointsFor;
      const sorted = [...rows.values()].sort(
        (a, b) => byRecord(a, b) || a.team.name.localeCompare(b.team.name),
      );

      const standings: Standing[] = [];
      sorted.forEach((row, index) => {
        const above = sorted[index - 1];
        const level = above !== undefined && byRecord(above, row) === 0;
        standings.push({
          rank: level ? (standings[index - 1]?.rank ?? index + 1) : index + 1,
          team: row.team,
          wins: row.wins,
          losses: row.losses,
          ties: row.ties,
          pointsFor: row.pointsFor / 100,
          pointsAgainst: row.pointsAgainst / 100,
        });
      });
      return { weeksPlayed: played.length, weeks: starts.length, teams: standings };
    },
  };
}
