// Matchups: who plays whom each week, the standings that follow, and the
// playoffs after them.
//
// The commissioner makes the schedule once the league's teams are in. From
// then on teams can neither join nor leave, since either would break it. A
// matchup has no score of its own: each side's score is its lineup's points
// for the week, which are frozen when the week closes (see closing.ts).
//
// Playoff matchups are not made here: each round appears when the week
// before it closes (see playoffs.ts).
import { randomInt } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type {
  ForecastRecord,
  LeagueHistory,
  LeagueSchedule,
  LeagueStandings,
  Matchup,
  MatchupDetail,
  NewSchedule,
  Playoffs,
  ScheduleWeek,
  WeekForecast,
  WeekState,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  type leagues,
  matchups,
  playoffSeeds,
  schedules,
  teamWeeks,
  users,
} from "../db/schema.ts";
import { LeagueError, lockAsCommissioner, requireMember, type Viewer } from "./access.ts";
import { MAX_PLAYOFF_TEAMS, playoffRound, roundsFor } from "./bracket.ts";
import { closeDueWeeks, settle } from "./closing.ts";
import { forecastOf, forecastRecord } from "./forecast.ts";
import { historyOf } from "./history.ts";
import { locksOf, slotsOf } from "./lineups.ts";
import {
  decided,
  frozenScores,
  type MatchupRow,
  playoffWeek,
  type ScheduleRow,
  type WeekScore,
} from "./playoffs.ts";
import { roundRobin } from "./schedule.ts";
import { rankTeams } from "./standings.ts";
import { addDays, closesAt, currentWeek, lastDayOf } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;

export const MAX_SCHEDULE_WEEKS = 30;
export { MAX_PLAYOFF_TEAMS };

/** A season cannot be scheduled to start further ahead than this. */
const MAX_WEEKS_AHEAD = 52;

/** Whether the league's season has been scheduled. */
export async function hasSchedule(tx: Db | Tx, leagueId: number): Promise<boolean> {
  const [row] = await tx
    .select({ leagueId: schedules.leagueId })
    .from(schedules)
    .where(eq(schedules.leagueId, leagueId));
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

/** Every week of a season in order: the regular season, then a week per playoff round. */
function weeksOf(schedule: ScheduleRow) {
  const rounds = schedule.playoffTeams >= 2 ? roundsFor(schedule.playoffTeams) : 0;
  return [
    ...Array.from({ length: schedule.weeks }, (_, index) => ({
      start: addDays(schedule.firstWeek, index * 7),
      playoff: null,
    })),
    ...Array.from({ length: rounds }, (_, index) => ({
      start: playoffWeek(schedule, index + 1),
      playoff: { round: index + 1, rounds },
    })),
  ];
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

  const scheduleRow = async (tx: Db | Tx, leagueId: number) =>
    (await tx.select().from(schedules).where(eq(schedules.leagueId, leagueId)))[0];

  const pairingsOf = (tx: Db | Tx, leagueId: number): Promise<MatchupRow[]> =>
    tx
      .select()
      .from(matchups)
      .where(eq(matchups.leagueId, leagueId))
      .orderBy(asc(matchups.week), asc(matchups.kind), asc(matchups.id));

  /**
   * Looks up a team's score for a week, in hundredths: the frozen points of
   * closed weeks, and the open week's locks scored as they stand. The league
   * must be settled first.
   */
  async function scoresOf(tx: Db | Tx, league: LeagueRow, at: Date) {
    const frozen = await frozenScores(tx, league.id);
    const open = currentWeek(at);
    const live = new Map<number, WeekScore>();
    for (const { teamId, lock } of await locksOf(tx, league, open)) {
      const points = Math.round(lock.fantasyPoints * 100);
      const so = live.get(teamId) ?? { total: 0, best: 0 };
      live.set(teamId, { total: so.total + points, best: Math.max(so.best, points) });
    }
    return (teamId: number, week: string): WeekScore =>
      week === open ? (live.get(teamId) ?? { total: 0, best: 0 }) : frozen(teamId, week);
  }

  type ScoreOf = Awaited<ReturnType<typeof scoresOf>>;

  /** Who won, once the week has closed. A playoff matchup always has a winner. */
  function resultOf(
    row: MatchupRow,
    state: WeekState,
    scoreOf: ScoreOf,
  ): Pick<Matchup, "winner" | "tiebreak"> {
    if (state !== "final") return { winner: null, tiebreak: null };
    if (row.kind !== "regular") return decided(row, scoreOf);
    const lead = scoreOf(row.homeTeamId, row.week).total - scoreOf(row.awayTeamId, row.week).total;
    return { winner: lead > 0 ? "home" : lead < 0 ? "away" : "tie", tiebreak: null };
  }

  async function scheduleOf(tx: Db | Tx, league: LeagueRow, viewer: Viewer) {
    const at = now();
    const [schedule, teams, pairings, seeds, scoreOf] = await Promise.all([
      scheduleRow(tx, league.id),
      teamsOf(tx, league.id),
      pairingsOf(tx, league.id),
      tx.select().from(playoffSeeds).where(eq(playoffSeeds.leagueId, league.id)),
      scoresOf(tx, league, at),
    ]);
    const base = {
      currentWeek: currentWeek(at),
      canEdit: league.endedAt === null && league.commissionerId === viewer.id,
    };
    if (!schedule) return { weeks: [], playoffs: null, ...base, canDiscard: false };

    const named = (teamId: number) => ({
      id: teamId,
      name: teams.find((team) => team.id === teamId)?.name ?? "",
    });
    const seeded = seeds
      .sort((a, b) => a.seed - b.seed)
      .map((row) => ({ seed: row.seed, team: named(row.teamId) }));

    let champion: Playoffs["champion"] = null;
    const weeks = weeksOf(schedule).map(({ start, playoff }, index): ScheduleWeek => {
      const state = stateOf(start, at);
      const mine = pairings.filter((pairing) => pairing.week === start);
      const side = (teamId: number, seed: number | null) => ({
        team: named(teamId),
        score: state === "upcoming" ? null : scoreOf(teamId, start).total / 100,
        seed,
      });
      const listed = mine.map((pairing): Matchup => {
        const result = resultOf(pairing, state, scoreOf);
        if (pairing.kind === "playoff" && playoff?.round === playoff?.rounds && result.winner) {
          champion = named(result.winner === "home" ? pairing.homeTeamId : pairing.awayTeamId);
        }
        return {
          id: pairing.id,
          kind: pairing.kind,
          home: side(pairing.homeTeamId, pairing.homeSeed),
          away: side(pairing.awayTeamId, pairing.awaySeed),
          ...result,
        };
      });

      const playing = new Set(mine.flatMap((pairing) => [pairing.homeTeamId, pairing.awayTeamId]));
      // In the regular season everyone without an opponent has a bye. In the
      // playoffs only the top seeds resting in the first round do.
      const resting = playoff
        ? playoff.round === 1 && seeded.length > 0
          ? playoffRound(schedule.playoffTeams, 1, schedule.reseed, new Set()).byes.flatMap(
              (seed) => seeded.find((row) => row.seed === seed)?.team ?? [],
            )
          : []
        : teams.filter((team) => !playing.has(team.id)).map((team) => named(team.id));
      return {
        number: index + 1,
        start,
        end: lastDayOf(start),
        state,
        playoff,
        matchups: listed,
        byes: resting,
      };
    });

    return {
      weeks,
      playoffs:
        schedule.playoffTeams >= 2
          ? {
              teams: schedule.playoffTeams,
              rounds: roundsFor(schedule.playoffTeams),
              reseed: schedule.reseed,
              seeds: seeded,
              champion,
            }
          : null,
      ...base,
      canDiscard: at < closesAt(schedule.firstWeek),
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
     * season is longer than one round. Playoffs, if asked for, follow it.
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
        const playoffTeams = input.playoffTeams ?? 0;
        if (playoffTeams === 1) {
          throw new LeagueError("conflict", "Playoffs need at least two teams.");
        }
        if (playoffTeams > teams.length) {
          throw new LeagueError(
            "conflict",
            `The league has ${teams.length} teams, so ${playoffTeams} cannot make the playoffs.`,
          );
        }

        await tx.insert(schedules).values({
          leagueId,
          firstWeek: input.firstWeek,
          weeks: input.weeks,
          playoffTeams,
          reseed: playoffTeams >= 2 && (input.reseed ?? false),
        });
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
        const schedule = await scheduleRow(tx, leagueId);
        if (!schedule) throw new LeagueError("conflict", "This league has no schedule.");
        if (at >= closesAt(schedule.firstWeek)) {
          throw new LeagueError(
            "conflict",
            "The season's first week has closed, so its schedule can no longer be discarded.",
          );
        }
        await tx.delete(matchups).where(eq(matchups.leagueId, leagueId));
        await tx.delete(playoffSeeds).where(eq(playoffSeeds.leagueId, leagueId));
        await tx.delete(schedules).where(eq(schedules.leagueId, leagueId));
      });
    },

    /** One matchup with both lineups, for anyone in the league. */
    async matchup(viewer: Viewer, leagueId: number, matchupId: number): Promise<MatchupDetail> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const at = now();
      const [schedule, teams, pairings] = await Promise.all([
        scheduleRow(db, leagueId),
        teamsOf(db, leagueId),
        pairingsOf(db, leagueId),
      ]);
      const pairing = pairings.find((candidate) => candidate.id === matchupId);
      if (!pairing || !schedule) throw noSuchMatchup();
      const weeks = weeksOf(schedule);
      const index = weeks.findIndex((week) => week.start === pairing.week);
      const state = stateOf(pairing.week, at);
      const locks = await locksOf(db, league, pairing.week);

      const scores = new Map<number, WeekScore>();
      const side = (teamId: number, seed: number | null) => {
        const team = teams.find((candidate) => candidate.id === teamId);
        if (!team) throw noSuchMatchup();
        const mine = locks.filter((lock) => lock.teamId === teamId);
        const points = mine.map(({ lock }) => Math.round(lock.fantasyPoints * 100));
        const score = {
          total: points.reduce((sum, value) => sum + value, 0),
          best: Math.max(0, ...points),
        };
        scores.set(teamId, score);
        return {
          team,
          seed,
          total: score.total / 100,
          bestGame: score.best / 100,
          slots: slotsOf(league, mine),
        };
      };
      const home = side(pairing.homeTeamId, pairing.homeSeed);
      const away = side(pairing.awayTeamId, pairing.awaySeed);
      return {
        id: pairing.id,
        leagueId,
        kind: pairing.kind,
        number: index + 1,
        playoff: weeks[index]?.playoff ?? null,
        week: {
          start: pairing.week,
          end: lastDayOf(pairing.week),
          closesAt: closesAt(pairing.week).toISOString(),
        },
        state,
        home,
        away,
        ...resultOf(pairing, state, (teamId) => scores.get(teamId) ?? { total: 0, best: 0 }),
      };
    },

    /**
     * How the open week is likely to end: every team's expected final score
     * and each side's chance in every matchup, for anyone in the league.
     */
    async forecast(viewer: Viewer, leagueId: number): Promise<WeekForecast> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return forecastOf(db, league, now());
    },

    /** How the forecast has done in the league's closed weeks, for anyone in it. */
    async forecastRecord(viewer: Viewer, leagueId: number): Promise<ForecastRecord> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return forecastRecord(db, league);
    },

    /** Every season of the league and what its people have done in them, for anyone in it. */
    async history(viewer: Viewer, leagueId: number): Promise<LeagueHistory> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return historyOf(db, leagueId);
    },

    /** The regular season table after the weeks that have closed, for anyone in the league. */
    async standings(viewer: Viewer, leagueId: number): Promise<LeagueStandings> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const at = now();
      const [schedule, teams, pairings, scoreOf, weighed] = await Promise.all([
        scheduleRow(db, leagueId),
        teamsOf(db, leagueId),
        pairingsOf(db, leagueId),
        frozenScores(db, leagueId),
        db
          .select({ teamId: teamWeeks.teamId, week: teamWeeks.week, possible: teamWeeks.possible })
          .from(teamWeeks)
          .where(eq(teamWeeks.leagueId, leagueId)),
      ]);
      const played = pairings.filter(
        (pairing) => pairing.kind === "regular" && stateOf(pairing.week, at) === "final",
      );
      const table = rankTeams(
        teams,
        played.map((pairing) => ({
          homeTeamId: pairing.homeTeamId,
          awayTeamId: pairing.awayTeamId,
          homeScore: scoreOf(pairing.homeTeamId, pairing.week).total,
          awayScore: scoreOf(pairing.awayTeamId, pairing.week).total,
        })),
        league.tiebreaker,
      );
      const regular = schedule ? weeksOf(schedule).filter((week) => week.playoff === null) : [];
      return {
        weeksPlayed: regular.filter((week) => stateOf(week.start, at) === "final").length,
        weeks: regular.length,
        playoffTeams: schedule?.playoffTeams ?? 0,
        teams: table.map((row) => {
          // Like the points, over the weeks the team had a matchup.
          const mine = weighed.filter(
            (week) =>
              week.teamId === row.team.id &&
              played.some(
                (pairing) =>
                  pairing.week === week.week &&
                  (pairing.homeTeamId === row.team.id || pairing.awayTeamId === row.team.id),
              ),
          );
          const left = mine.reduce(
            (sum, week) => sum + week.possible - scoreOf(row.team.id, week.week).total,
            0,
          );
          return {
            ...row,
            pointsFor: row.pointsFor / 100,
            pointsAgainst: row.pointsAgainst / 100,
            pointsLeft: mine.length === 0 ? null : left / 100,
          };
        }),
      };
    },
  };
}
