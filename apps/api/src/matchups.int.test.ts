// Matchups end to end: the real app and Postgres, a small made-up NBA, and a
// clock the tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  League,
  LeagueSchedule,
  LeagueStandings,
  MatchupDetail,
  TeamLineup,
} from "./contract.ts";
import { createDb } from "./db/client.ts";
import { games, playerGameStats, players, teams } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { TEST_ORIGIN, testBrowser } from "./testing.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

/** Three weeks from Monday 30 November 2026. Each closes the Monday after at 17:00 UTC. */
const WEEKS = ["2026-11-30", "2026-12-07", "2026-12-14"] as const;
const [WEEK_1, WEEK_2, WEEK_3] = WEEKS;
const SUNDAY_BEFORE = new Date("2026-11-29T15:00:00Z");
let clock = SUNDAY_BEFORE;
const now = () => clock;
const at = (iso: string) => {
  clock = new Date(iso);
};

const auth = createAuth({
  db,
  secret: "a-secret-for-tests-that-is-long-enough",
  appUrl: TEST_ORIGIN,
  trustedOrigins: [],
});
const app = createApp({
  pingDb: database.ping,
  authHandler: auth.handler,
  getUser: auth.getUser,
  trustedOrigins: [TEST_ORIGIN],
  emailEnabled: false,
  leagues: createLeagueService(db, now),
  rosters: createRosterService(db, now),
  lineups: createLineupService(db, now),
  matchups: createMatchupService(db, now),
});

/** Four guards, two on each of two NBA teams that play each other every Tuesday. */
let guard: number[];
let nbaTeam: number[];
let tuesday: Record<string, number>;

async function seedNba() {
  const inserted = await db
    .insert(teams)
    .values([
      { abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ])
    .returning({ id: teams.id });
  nbaTeam = inserted.map((row) => row.id);
  const [bos, det] = nbaTeam;
  if (!bos || !det) throw new Error("teams missing");

  const people = await db
    .insert(players)
    .values([
      { fullName: "Sam Fixture", teamId: bos, position: "G" },
      { fullName: "Gil Standin", teamId: bos, position: "G" },
      { fullName: "Kit Unreal", teamId: det, position: "G" },
      { fullName: "Lee Benchwarmer", teamId: det, position: "G" },
    ])
    .returning({ id: players.id });
  guard = people.map((row) => row.id);

  tuesday = {};
  for (const week of WEEKS) {
    const day = new Date(new Date(`${week}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const [made] = await db
      .insert(games)
      .values({
        season: 2027,
        stage: "regular",
        gameDay: day,
        // 7 pm Eastern is midnight UTC on the next day.
        startsAt: new Date(new Date(`${day}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000),
        status: "final",
        homeTeamId: bos,
        awayTeamId: det,
      })
      .returning({ id: games.id });
    if (!made) throw new Error("game missing");
    tuesday[week] = made.id;
  }
}

/** Gives the four guards these points in a week's game, in order. */
async function play(week: string, points: number[]) {
  const gameId = tuesday[week];
  if (!gameId) throw new Error(`no game in ${week}`);
  await db.insert(playerGameStats).values(
    points.map((scored, index) => ({
      gameId,
      playerId: guard[index] as number,
      teamId: nbaTeam[index < 2 ? 0 : 1] as number,
      starter: true,
      didNotPlay: false,
      minutes: 30,
      stats: { points: scored } satisfies StatLine,
      isFinal: true,
      sourceProvider: "test",
    })),
  );
}

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  clock = SUNDAY_BEFORE;
  await db.execute(sql`truncate users, leagues, teams, players, games restart identity cascade`);
  await seedNba();
});

type Browser = ReturnType<typeof testBrowser>;

async function signedUp(name: string) {
  const user = testBrowser(app);
  const res = await user.post("/api/auth/sign-up/email", {
    name,
    email: `${name.toLowerCase()}@example.com`,
    password: "correct horse battery",
  });
  expect(res.status).toBe(200);
  return user;
}

const NAMES = ["Ana", "Ben", "Cat", "Dee", "Eli"];

/**
 * A league of one-guard lineups with this many teams, made the Sunday before
 * week 1. Ana is the commissioner; each of the first four teams has one of
 * the guards, in order.
 */
async function leagueOf(size: number) {
  const users: Browser[] = [];
  const ana = await signedUp("Ana");
  users.push(ana);
  const created = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Team Ana",
    rosterSize: 2,
    lineupSlots: { G: 1, F: 0, C: 0, UTIL: 0 },
  });
  expect(created.status).toBe(201);
  let league = (await created.json()) as League;
  for (const name of NAMES.slice(1, size)) {
    const user = await signedUp(name);
    const joined = await user.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: `Team ${name}`,
    });
    expect(joined.status).toBe(201);
    league = (await joined.json()) as League;
    users.push(user);
  }
  const base = `/api/v1/leagues/${league.id}`;
  const teamIds = league.teams.map((team) => team.id);
  for (const [index, user] of users.entries()) {
    if (guard[index] === undefined) continue;
    const added = await user.post(`${base}/teams/${teamIds[index]}/players`, {
      playerId: guard[index],
    });
    expect(added.status).toBe(201);
  }
  return { users, ana, league, base, teamIds };
}

const scheduleOf = async (user: Browser, base: string) =>
  (await (await user.get(`${base}/schedule`)).json()) as LeagueSchedule;
const standingsOf = async (user: Browser, base: string) =>
  (await (await user.get(`${base}/standings`)).json()) as LeagueStandings;
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;
const start = (user: Browser, base: string, firstWeek: string, weeks: number) =>
  user.post(`${base}/schedule`, { firstWeek, weeks });
/** "Team Ana 2-0-1" for every team, in the table's order. */
const table = (standings: LeagueStandings) =>
  standings.teams.map((row) => `${row.team.name} ${row.wins}-${row.losses}-${row.ties}`);

describe("making the schedule", () => {
  it("pairs every team each week and plays everyone once before repeating", async () => {
    const { ana, base, teamIds } = await leagueOf(4);
    const before = await scheduleOf(ana, base);
    expect(before).toEqual({
      weeks: [],
      currentWeek: "2026-11-23",
      canEdit: true,
      canDiscard: false,
    });

    const made = await start(ana, base, WEEK_1, 6);
    expect(made.status).toBe(201);
    const schedule = (await made.json()) as LeagueSchedule;
    expect(schedule.canDiscard).toBe(true);
    expect(schedule.weeks.map((week) => [week.number, week.start, week.end, week.state])).toEqual([
      [1, "2026-11-30", "2026-12-06", "upcoming"],
      [2, "2026-12-07", "2026-12-13", "upcoming"],
      [3, "2026-12-14", "2026-12-20", "upcoming"],
      [4, "2026-12-21", "2026-12-27", "upcoming"],
      [5, "2026-12-28", "2027-01-03", "upcoming"],
      [6, "2027-01-04", "2027-01-10", "upcoming"],
    ]);
    for (const week of schedule.weeks) {
      expect(week.byes).toEqual([]);
      expect(week.matchups).toHaveLength(2);
      expect(week.matchups.flatMap((m) => [m.home.team.id, m.away.team.id]).sort()).toEqual(
        [...teamIds].sort(),
      );
      expect(week.matchups.every((m) => m.home.score === null && m.away.score === null)).toBe(true);
    }
    const pair = (m: { home: { team: { id: number } }; away: { team: { id: number } } }) =>
      [m.home.team.id, m.away.team.id].sort().join("v");
    const round = (from: number) =>
      schedule.weeks.slice(from, from + 3).flatMap((week) => week.matchups.map(pair));
    // Three weeks are one round of four teams: all six pairs, each once.
    expect(new Set(round(0)).size).toBe(6);
    expect(round(3)).toEqual(round(0));
    // The second round swaps sides.
    expect(schedule.weeks[3]?.matchups[0]?.home.team.id).toBe(
      schedule.weeks[0]?.matchups[0]?.away.team.id,
    );
    expect(await scheduleOf(ana, base)).toEqual(schedule);
  });

  it("gives one team a bye each week when the count is odd", async () => {
    const { ana, base } = await leagueOf(5);
    const schedule = (await (await start(ana, base, WEEK_1, 5)).json()) as LeagueSchedule;
    expect(schedule.weeks.every((week) => week.matchups.length === 2)).toBe(true);
    const byes = schedule.weeks.map((week) => week.byes.map((team) => team.name));
    expect(byes.every((names) => names.length === 1)).toBe(true);
    expect(byes.flat().sort()).toEqual(NAMES.map((name) => `Team ${name}`).sort());
  });

  it("is the commissioner's to do, once, with two teams or more, from this week on", async () => {
    const { users, ana, base } = await leagueOf(2);
    const ben = users[1] as Browser;
    expect((await start(ben, base, WEEK_1, 3)).status).toBe(403);
    expect((await ben.delete(`${base}/schedule`)).status).toBe(403);
    expect((await scheduleOf(ben, base)).canEdit).toBe(false);

    for (const bad of [
      { firstWeek: "2026-12-01", weeks: 3 },
      { firstWeek: WEEK_1, weeks: 0 },
      { firstWeek: WEEK_1, weeks: 31 },
      { firstWeek: "soon", weeks: 3 },
    ]) {
      expect((await ana.post(`${base}/schedule`, bad)).status).toBe(400);
    }

    const tooEarly = await start(ana, base, "2026-11-16", 3);
    expect(tooEarly.status).toBe(409);
    expect((await errorOf(tooEarly)).message).toBe(
      "That week is over. Start with this week or a later one.",
    );
    expect((await start(ana, base, "2028-01-03", 3)).status).toBe(409);
    expect((await ana.delete(`${base}/schedule`)).status).toBe(409);

    // The week the league was made in is still open on Sunday, so it can start there.
    expect((await start(ana, base, "2026-11-23", 3)).status).toBe(201);
    const again = await start(ana, base, WEEK_1, 3);
    expect(again.status).toBe(409);
    expect((await errorOf(again)).message).toBe(
      "This league already has a schedule. Discard it before making a new one.",
    );

    const outsider = await signedUp("Zed");
    expect((await outsider.get(`${base}/schedule`)).status).toBe(404);
    expect((await outsider.get(`${base}/standings`)).status).toBe(404);
  });

  it("needs two teams", async () => {
    const { ana, base } = await leagueOf(1);
    const refused = await start(ana, base, WEEK_1, 3);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe("A schedule needs at least two teams.");
  });

  it("closes the league to teams joining and leaving until it is discarded", async () => {
    const { users, ana, league, base, teamIds } = await leagueOf(2);
    expect(league.hasSchedule).toBe(false);
    expect((await start(ana, base, WEEK_1, 3)).status).toBe(201);
    expect(((await (await ana.get(base)).json()) as League).hasSchedule).toBe(true);

    const cat = await signedUp("Cat");
    const join = () => cat.post(`/api/v1/invites/${league.inviteCode}/join`, { teamName: "Late" });
    const refused = await join();
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe(
      "This league's schedule is made, so no more teams can join.",
    );
    const ben = users[1] as Browser;
    const leaving = await ben.delete(`${base}/teams/${teamIds[1]}`);
    expect(leaving.status).toBe(409);
    expect((await errorOf(leaving)).message).toMatch(/^The league's schedule is made/);

    // Discarding works until the first week closes, and opens the league again.
    at("2026-12-07T16:59:00Z");
    expect((await ana.delete(`${base}/schedule`)).status).toBe(204);
    expect((await scheduleOf(ana, base)).weeks).toEqual([]);
    expect((await join()).status).toBe(201);
    expect((await start(ana, base, WEEK_1, 3)).status).toBe(201);

    at("2026-12-07T17:00:00Z");
    const tooLate = await ana.delete(`${base}/schedule`);
    expect(tooLate.status).toBe(409);
    expect((await errorOf(tooLate)).message).toBe(
      "The season's first week has closed, so its schedule can no longer be discarded.",
    );
  });
});

describe("a matchup", () => {
  it("shows both lineups, live while the week is open and frozen once it closes", async () => {
    const { users, ana, base, teamIds } = await leagueOf(2);
    const ben = users[1] as Browser;
    const schedule = (await (await start(ana, base, WEEK_1, 2)).json()) as LeagueSchedule;
    const id = schedule.weeks[0]?.matchups[0]?.id;
    const matchupOf = async (user: Browser, matchupId = id) =>
      (await (await user.get(`${base}/matchups/${matchupId}`)).json()) as MatchupDetail;
    const sideOf = (matchup: MatchupDetail, teamId: number | undefined) =>
      matchup.home.team.id === teamId ? matchup.home : matchup.away;

    const early = await matchupOf(ana);
    expect(early).toMatchObject({
      id,
      number: 1,
      week: { start: WEEK_1, end: "2026-12-06", closesAt: "2026-12-07T17:00:00.000Z" },
      state: "upcoming",
    });
    expect(early.home.total).toBe(0);
    expect(early.home.slots).toEqual([{ slot: "G", lock: null }]);

    // Ana's guard scores 30 and Ben's 20. Only Ana locks hers.
    await play(WEEK_1, [30, 20, 0, 0]);
    at("2026-12-02T15:00:00Z");
    const locked = await ana.post(`${base}/teams/${teamIds[0]}/lineup/locks`, {
      playerId: guard[0],
      gameId: tuesday[WEEK_1],
      slot: "G",
    });
    expect(locked.status).toBe(201);

    const open = await matchupOf(ben);
    expect(open.state).toBe("open");
    expect(sideOf(open, teamIds[0])).toMatchObject({
      team: { name: "Team Ana", owner: { name: "Ana" } },
      total: 30,
      slots: [{ slot: "G", lock: { player: { name: "Sam Fixture" }, fantasyPoints: 30 } }],
    });
    expect(sideOf(open, teamIds[1]).total).toBe(0);
    const during = (await scheduleOf(ana, base)).weeks[0];
    expect(during?.state).toBe("open");
    expect(
      during?.matchups[0] && [during.matchups[0].home.score, during.matchups[0].away.score].sort(),
    ).toEqual([0, 30]);
    expect((await scheduleOf(ana, base)).weeks[1]?.matchups[0]?.home.score).toBeNull();
    expect(table(await standingsOf(ana, base))).toEqual(["Team Ana 0-0-0", "Team Ben 0-0-0"]);

    // The close fills Ben's slot with his guard's 20 and freezes both scores.
    at("2026-12-07T17:00:00Z");
    const final = await matchupOf(ana);
    expect(final.state).toBe("final");
    expect(sideOf(final, teamIds[0]).total).toBe(30);
    expect(sideOf(final, teamIds[1])).toMatchObject({
      total: 20,
      slots: [{ lock: { player: { name: "Gil Standin" }, auto: true } }],
    });
    expect(table(await standingsOf(ana, base))).toEqual(["Team Ana 1-0-0", "Team Ben 0-1-0"]);

    // Neither a stat correction nor a new scoring rule reaches a closed week.
    await db.execute(sql`update player_game_stats set stats = '{"points": 99}'`);
    const changed = await ana.patch(base, {
      scoringRules: { weights: { points: 5 }, bonuses: [] },
    });
    expect(changed.status).toBe(200);
    const after = await matchupOf(ana);
    expect(sideOf(after, teamIds[0]).total).toBe(30);
    expect(sideOf(after, teamIds[1]).total).toBe(20);
    const lineup = (await (
      await ana.get(`${base}/teams/${teamIds[0]}/lineup?week=${WEEK_1}`)
    ).json()) as TeamLineup;
    expect(lineup.total).toBe(30);
    const standings = await standingsOf(ana, base);
    expect(standings).toMatchObject({ weeksPlayed: 1, weeks: 2 });
    expect(standings.teams[0]).toMatchObject({
      rank: 1,
      team: { name: "Team Ana" },
      pointsFor: 30,
      pointsAgainst: 20,
    });

    expect((await ana.get(`${base}/matchups/999999`)).status).toBe(404);
    expect((await ana.get(`${base}/matchups/nope`)).status).toBe(400);
  });

  it("closes a week under the rules it was played with, even if nobody looked in between", async () => {
    const { ana, base, teamIds } = await leagueOf(2);
    await start(ana, base, WEEK_1, 1);
    await play(WEEK_1, [30, 20, 0, 0]);

    // The first request after the close is the commissioner doubling points.
    at("2026-12-08T15:00:00Z");
    const changed = await ana.patch(base, {
      scoringRules: { weights: { points: 2 }, bonuses: [] },
    });
    expect(changed.status).toBe(200);
    const standings = await standingsOf(ana, base);
    expect(standings.teams.map((row) => [row.team.id, row.pointsFor])).toEqual([
      [teamIds[0], 30],
      [teamIds[1], 20],
    ]);
  });
});

describe("standings", () => {
  it("count wins, losses and ties from closed weeks, a tie being half a win", async () => {
    const { ana, base } = await leagueOf(4);
    const schedule = (await (await start(ana, base, WEEK_1, 3)).json()) as LeagueSchedule;
    const before = await standingsOf(ana, base);
    expect(before).toMatchObject({ weeksPlayed: 0, weeks: 3 });
    expect(before.teams.map((row) => row.rank)).toEqual([1, 1, 1, 1]);

    // Each team's guard is filled in at the close, so a team scores what its
    // guard scored: Ana, Ben, Cat and Dee in that order.
    await play(WEEK_1, [30, 20, 20, 10]);
    await play(WEEK_2, [10, 10, 10, 10]);
    await play(WEEK_3, [5, 40, 15, 25]);
    const points: Record<string, number[]> = {
      "Team Ana": [30, 10, 5],
      "Team Ben": [20, 10, 40],
      "Team Cat": [20, 10, 15],
      "Team Dee": [10, 10, 25],
    };

    at("2026-12-21T17:00:00Z");
    const expected = new Map(
      Object.keys(points).map((name) => [
        name,
        { wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 },
      ]),
    );
    const played = await scheduleOf(ana, base);
    expect(played.weeks.map((week) => week.state)).toEqual(["final", "final", "final"]);
    for (const [index, week] of played.weeks.entries()) {
      // The pairs are the ones made at the start.
      expect(week.matchups.map((m) => m.id)).toEqual(
        schedule.weeks[index]?.matchups.map((m) => m.id),
      );
      for (const { home, away } of week.matchups) {
        const scores = [home, away].map((side) => points[side.team.name]?.[index] ?? -1);
        expect([home.score, away.score]).toEqual(scores);
        const [mine, theirs] = [home, away].map((side) => expected.get(side.team.name));
        const [a = 0, b = 0] = scores;
        if (!mine || !theirs) throw new Error("unknown team");
        mine.pointsFor += a;
        mine.pointsAgainst += b;
        theirs.pointsFor += b;
        theirs.pointsAgainst += a;
        if (a === b) {
          mine.ties += 1;
          theirs.ties += 1;
        } else {
          (a > b ? mine : theirs).wins += 1;
          (a > b ? theirs : mine).losses += 1;
        }
      }
    }

    const standings = await standingsOf(ana, base);
    expect(standings).toMatchObject({ weeksPlayed: 3, weeks: 3 });
    for (const row of standings.teams) {
      expect(row).toMatchObject(expected.get(row.team.name) ?? {});
    }
    // Week 2 was all ties: everyone has at least one.
    expect(standings.teams.every((row) => row.ties >= 1)).toBe(true);
    // Sorted by record with a tie as half a win, then by points scored.
    const value = (row: (typeof standings.teams)[number]) => 2 * row.wins + row.ties;
    for (const [index, row] of standings.teams.entries()) {
      const above = standings.teams[index - 1];
      if (!above) continue;
      expect(value(above)).toBeGreaterThanOrEqual(value(row));
      if (value(above) === value(row)) {
        expect(above.pointsFor).toBeGreaterThanOrEqual(row.pointsFor);
      }
      expect(row.rank).toBeGreaterThanOrEqual(above.rank);
    }
    expect(standings.teams[0]?.rank).toBe(1);
  });

  it("leave a bye week out of a team's record", async () => {
    const { ana, base } = await leagueOf(3);
    const schedule = (await (await start(ana, base, WEEK_1, 1)).json()) as LeagueSchedule;
    const resting = schedule.weeks[0]?.byes[0]?.name;
    await play(WEEK_1, [30, 20, 10, 0]);
    at("2026-12-07T17:00:00Z");
    const standings = await standingsOf(ana, base);
    const row = standings.teams.find((candidate) => candidate.team.name === resting);
    expect(row).toMatchObject({ wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 });
    // Not having played ranks between having won and having lost.
    expect(standings.teams.map((candidate) => candidate.rank)).toEqual([1, 2, 3]);
    expect(standings.teams[0]?.wins).toBe(1);
    expect(standings.teams[1]?.team.name).toBe(resting);
    expect(standings.teams[2]?.losses).toBe(1);
  });

  it("are level for everyone in a league with no schedule", async () => {
    const { ana, base } = await leagueOf(2);
    expect(await standingsOf(ana, base)).toMatchObject({
      weeksPlayed: 0,
      weeks: 0,
      teams: [
        { rank: 1, team: { name: "Team Ana" }, wins: 0, losses: 0, ties: 0 },
        { rank: 1, team: { name: "Team Ben" }, wins: 0, losses: 0, ties: 0 },
      ],
    });
  });
});
