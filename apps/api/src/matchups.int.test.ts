// Matchups end to end: the real app and Postgres, a small made-up NBA, and a
// clock the tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  ForecastRecord,
  League,
  LeagueHistory,
  LeagueSchedule,
  LeagueStandings,
  MatchupDetail,
  TeamLineup,
  WeekForecast,
} from "./contract.ts";
import { createDb } from "./db/client.ts";
import { games, playerGameStats, playerInjuries, players, teams } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { createTradeService } from "./leagues/trades.ts";
import { createWaiverService } from "./leagues/waivers.ts";
import { createLiveService } from "./live/index.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { TEST_ORIGIN, testBrowser } from "./testing.ts";
import { createTokenService } from "./tokens.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

/** Five weeks from Monday 30 November 2026. Each closes the Monday after at 17:00 UTC. */
const WEEKS = ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"] as const;
const [WEEK_1, WEEK_2, WEEK_3, WEEK_4, WEEK_5] = WEEKS;
/** When each of those weeks closes. */
const CLOSE = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"].map(
  (day) => `${day}T17:00:00Z`,
) as [string, string, string, string, string];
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
  draft: createDraftService(db, now),
  trades: createTradeService(db, now),
  waivers: createWaiverService(db, now),
  feed: createFeedService(db, now),
  tokens: createTokenService(db, now),
  emails: createEmailSettingsService(db),
  live: createLiveService(db),
});

/** Six guards, three on each of two NBA teams that play each other every Tuesday. */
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
      { fullName: "Gil Standin", teamId: det, position: "G" },
      { fullName: "Kit Unreal", teamId: bos, position: "G" },
      { fullName: "Lee Benchwarmer", teamId: det, position: "G" },
      { fullName: "Max Madeup", teamId: bos, position: "G" },
      { fullName: "Noa Placeholder", teamId: det, position: "G" },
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

/** Gives the guards these points in a week's game, in order. */
async function play(week: string, points: number[]) {
  const gameId = tuesday[week];
  if (!gameId) throw new Error(`no game in ${week}`);
  await db.insert(playerGameStats).values(
    points.map((scored, index) => ({
      gameId,
      playerId: guard[index] as number,
      teamId: nbaTeam[index % 2] as number,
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

const NAMES = ["Ana", "Ben", "Cat", "Dee", "Eli", "Fay"];

/**
 * A league with this many teams, made the Sunday before week 1. Ana is the
 * commissioner. Each team has a guard, in order, and a lineup of one guard;
 * or, asked for two each, the first team has the first two guards and so on.
 */
async function leagueOf(size: number, guardsEach = 1) {
  const users: Browser[] = [];
  const ana = await signedUp("Ana");
  users.push(ana);
  const created = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Team Ana",
    rosterSize: 2,
    lineupSlots: { G: guardsEach, F: 0, C: 0, UTIL: 0 },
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
    for (const playerId of guard.slice(index * guardsEach, (index + 1) * guardsEach)) {
      const added = await user.post(`${base}/teams/${teamIds[index]}/players`, { playerId });
      expect(added.status).toBe(201);
    }
  }
  return { users, ana, league, base, teamIds };
}

const scheduleOf = async (user: Browser, base: string) =>
  (await (await user.get(`${base}/schedule`)).json()) as LeagueSchedule;
const standingsOf = async (user: Browser, base: string) =>
  (await (await user.get(`${base}/standings`)).json()) as LeagueStandings;
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;
const start = (
  user: Browser,
  base: string,
  firstWeek: string,
  weeks: number,
  playoffs: { playoffTeams?: number; reseed?: boolean } = {},
) => user.post(`${base}/schedule`, { firstWeek, weeks, ...playoffs });
/** "Team Ana 2-0-1" for every team, in the table's order. */
const table = (standings: LeagueStandings) =>
  standings.teams.map((row) => `${row.team.name} ${row.wins}-${row.losses}-${row.ties}`);

describe("making the schedule", () => {
  it("pairs every team each week and plays everyone once before repeating", async () => {
    const { ana, base, teamIds } = await leagueOf(4);
    const before = await scheduleOf(ana, base);
    expect(before).toEqual({
      weeks: [],
      playoffs: null,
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
    expect(byes.flat().sort()).toEqual(
      NAMES.slice(0, 5)
        .map((name) => `Team ${name}`)
        .sort(),
    );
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
    await play(WEEK_1, [30, 20]);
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
    await play(WEEK_1, [30, 20]);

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

  it("put head to head before points when the league says so", async () => {
    const { ana, base } = await leagueOf(4);
    const schedule = (await (await start(ana, base, WEEK_1, 3)).json()) as LeagueSchedule;
    // Ana beats Ben and Dee, Ben beats Cat and Dee by a lot, Cat beats Ana, Dee beats Cat.
    const names = ["Team Ana", "Team Ben", "Team Cat", "Team Dee"];
    const beats: Record<string, string[]> = {
      "Team Ana": ["Team Ben", "Team Dee"],
      "Team Ben": ["Team Cat", "Team Dee"],
      "Team Cat": ["Team Ana"],
      "Team Dee": ["Team Cat"],
    };
    for (const [index, week] of [WEEK_1, WEEK_2, WEEK_3].entries()) {
      const scores = names.map((name) => {
        const pair = schedule.weeks[index]?.matchups.find(
          (m) => m.home.team.name === name || m.away.team.name === name,
        );
        const other = pair?.home.team.name === name ? pair.away.team.name : pair?.home.team.name;
        if (!other) throw new Error("no opponent");
        return beats[name]?.includes(other) ? (name === "Team Ben" ? 60 : 20) : 10;
      });
      await play(week, scores);
    }
    at("2026-12-21T17:00:00Z");
    // Ana and Ben are both 2-1, and Ben scored more.
    expect(table(await standingsOf(ana, base)).slice(0, 2)).toEqual([
      "Team Ben 2-1-0",
      "Team Ana 2-1-0",
    ]);
    const changed = await ana.patch(base, { tiebreaker: "head_to_head" });
    expect(await changed.json()).toMatchObject({ tiebreaker: "head_to_head" });
    expect(table(await standingsOf(ana, base)).slice(0, 2)).toEqual([
      "Team Ana 2-1-0",
      "Team Ben 2-1-0",
    ]);
    expect((await ana.patch(base, { tiebreaker: "coin" })).status).toBe(400);
  });

  it("leave a bye week out of a team's record", async () => {
    const { ana, base } = await leagueOf(3);
    const schedule = (await (await start(ana, base, WEEK_1, 1)).json()) as LeagueSchedule;
    const resting = schedule.weeks[0]?.byes[0]?.name;
    await play(WEEK_1, [30, 20, 10]);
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

/** "(1) Team Ana v (4) Team Dee", with "playoff" or "third_place" in front. */
const pairs = (week: LeagueSchedule["weeks"][number] | undefined) =>
  (week?.matchups ?? []).map(
    (m) => `${m.kind}: (${m.home.seed}) ${m.home.team.name} v (${m.away.seed}) ${m.away.team.name}`,
  );
const winners = (week: LeagueSchedule["weeks"][number] | undefined) =>
  (week?.matchups ?? []).map((m) => (m.winner === "home" ? m.home : m.away).team.name);

describe("playoffs", () => {
  it("seed the top teams when the regular season ends, then play down to a champion", async () => {
    const { ana, base } = await leagueOf(4);
    // Three weeks is everyone against everyone. Ana always scores most and Dee least.
    const made = (await (
      await start(ana, base, WEEK_1, 3, { playoffTeams: 4 })
    ).json()) as LeagueSchedule;
    expect(made.playoffs).toEqual({
      teams: 4,
      rounds: 2,
      reseed: false,
      seeds: [],
      champion: null,
    });
    expect(made.weeks.map((week) => [week.number, week.start, week.playoff])).toEqual([
      [1, WEEK_1, null],
      [2, WEEK_2, null],
      [3, WEEK_3, null],
      [4, WEEK_4, { round: 1, rounds: 2 }],
      [5, WEEK_5, { round: 2, rounds: 2 }],
    ]);
    expect(made.weeks.slice(3).map((week) => [week.matchups, week.byes])).toEqual([
      [[], []],
      [[], []],
    ]);
    for (const week of [WEEK_1, WEEK_2, WEEK_3]) await play(week, [40, 30, 20, 10]);

    // The playoffs are not drawn until the last regular season week closes.
    at("2026-12-21T16:59:00Z");
    expect((await scheduleOf(ana, base)).playoffs?.seeds).toEqual([]);
    at(CLOSE[2]);
    const seeded = await scheduleOf(ana, base);
    expect(seeded.playoffs?.seeds.map((row) => `${row.seed} ${row.team.name}`)).toEqual([
      "1 Team Ana",
      "2 Team Ben",
      "3 Team Cat",
      "4 Team Dee",
    ]);
    expect(pairs(seeded.weeks[3])).toEqual([
      "playoff: (1) Team Ana v (4) Team Dee",
      "playoff: (2) Team Ben v (3) Team Cat",
    ]);
    expect(seeded.weeks[3]).toMatchObject({ state: "open", byes: [] });
    expect(seeded.weeks[4]?.matchups).toEqual([]);
    expect(await standingsOf(ana, base)).toMatchObject({
      weeksPlayed: 3,
      weeks: 3,
      playoffTeams: 4,
    });

    // The fourth seed knocks out the first. The final and the game for third follow.
    await play(WEEK_4, [10, 30, 20, 50]);
    at(CLOSE[3]);
    const semis = await scheduleOf(ana, base);
    expect(winners(semis.weeks[3])).toEqual(["Team Dee", "Team Ben"]);
    expect(pairs(semis.weeks[4])).toEqual([
      "playoff: (2) Team Ben v (4) Team Dee",
      "third_place: (1) Team Ana v (3) Team Cat",
    ]);
    expect(semis.playoffs?.champion).toBeNull();

    // The final ends level, each side with one game of 25: the better seed takes it.
    await play(WEEK_5, [5, 25, 40, 25]);
    at(CLOSE[4]);
    const done = await scheduleOf(ana, base);
    expect(done.weeks[4]?.matchups.map((m) => [m.kind, m.winner, m.tiebreak])).toEqual([
      ["playoff", "home", "seed"],
      ["third_place", "away", null],
    ]);
    expect(done.playoffs?.champion?.name).toBe("Team Ben");

    const final = (await (
      await ana.get(`${base}/matchups/${done.weeks[4]?.matchups[0]?.id}`)
    ).json()) as MatchupDetail;
    expect(final).toMatchObject({
      kind: "playoff",
      number: 5,
      playoff: { round: 2, rounds: 2 },
      state: "final",
      home: { team: { name: "Team Ben" }, seed: 2, total: 25, bestGame: 25 },
      away: { team: { name: "Team Dee" }, seed: 4, total: 25, bestGame: 25 },
      winner: "home",
      tiebreak: "seed",
    });

    // The table is the regular season's and the playoffs leave it alone.
    expect(table(await standingsOf(ana, base))).toEqual([
      "Team Ana 3-0-0",
      "Team Ben 2-1-0",
      "Team Cat 1-2-0",
      "Team Dee 0-3-0",
    ]);
  });

  it.each([
    { reseed: false, semis: ["playoff: (1) v (5)", "playoff: (2) v (6)"] },
    { reseed: true, semis: ["playoff: (1) v (6)", "playoff: (2) v (5)"] },
  ])(
    "rest the top seeds of six, then keep the bracket or draw again (reseed: $reseed)",
    async ({ reseed, semis }) => {
      const { ana, base, league } = await leagueOf(6);
      await start(ana, base, WEEK_1, 1, { playoffTeams: 6, reseed });
      await play(WEEK_1, [60, 50, 40, 30, 20, 10]);
      at(CLOSE[0]);
      const seeded = await scheduleOf(ana, base);
      expect(seeded.playoffs).toMatchObject({ teams: 6, rounds: 3, reseed });
      const seeds = seeded.playoffs?.seeds ?? [];
      expect(seeds).toHaveLength(6);
      const seedOf = new Map(seeds.map((row) => [row.team.name, row.seed]));
      /** Gives each team's guard the points its seed is to score this week. */
      const playSeeds = (week: string, points: Record<number, number>) =>
        play(
          week,
          league.teams.map((_, index) => points[seedOf.get(`Team ${NAMES[index]}`) ?? 0] ?? 0),
        );
      const bare = (week: LeagueSchedule["weeks"][number] | undefined) =>
        (week?.matchups ?? []).map((m) => `${m.kind}: (${m.home.seed}) v (${m.away.seed})`).sort();

      const first = seeded.weeks[1];
      expect(bare(first)).toEqual(["playoff: (3) v (6)", "playoff: (4) v (5)"]);
      expect(first?.byes).toEqual(seeds.slice(0, 2).map((row) => row.team));

      // Both lower seeds win.
      await playSeeds(WEEK_2, { 1: 99, 2: 99, 3: 10, 4: 10, 5: 20, 6: 20 });
      at(CLOSE[1]);
      const second = (await scheduleOf(ana, base)).weeks[2];
      expect(bare(second)).toEqual(semis);
      expect(second?.byes).toEqual([]);

      // The top two win their semifinals, so 5 and 6 play for third.
      await playSeeds(WEEK_3, { 1: 50, 2: 40, 5: 30, 6: 20 });
      at(CLOSE[2]);
      expect(bare((await scheduleOf(ana, base)).weeks[3])).toEqual([
        "playoff: (1) v (2)",
        "third_place: (5) v (6)",
      ]);

      await playSeeds(WEEK_4, { 1: 10, 2: 11, 5: 1, 6: 2 });
      at(CLOSE[3]);
      const done = await scheduleOf(ana, base);
      expect(done.playoffs?.champion).toEqual(seeds[1]?.team);
      expect(done.weeks.map((week) => week.state)).toEqual(Array(4).fill("final"));

      // The final and the game for third decide the top four places; the two
      // that went out in the first round follow in the table's order.
      const history = (await (await ana.get(`${base}/history`)).json()) as LeagueHistory;
      expect(history.seasons).toHaveLength(1);
      const [season] = history.seasons;
      expect(season).toMatchObject({ season: 2027, over: false });
      expect(season?.teams.map((row) => seedOf.get(row.team.name))).toEqual([2, 1, 6, 5, 3, 4]);
      expect(season?.teams.map((row) => row.place)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(season?.teams.map((row) => row.champion)).toEqual([true, ...Array(5).fill(false)]);
      expect(history.owners).toHaveLength(6);
      expect(history.owners[0]).toMatchObject({
        owner: { name: seeds[1]?.team.name.replace("Team ", "") },
        seasons: 1,
        championships: 1,
      });
      expect(history.bestWeek).toMatchObject({ season: 2027, week: WEEK_2, points: 99 });
    },
  );

  it("give a level matchup to the team with the best single game", async () => {
    const { ana, base } = await leagueOf(2, 2);
    await start(ana, base, WEEK_1, 1, { playoffTeams: 2 });
    // Ben wins the one regular season week and is the top seed.
    await play(WEEK_1, [10, 10, 20, 20]);
    // In the final both score 40, Ana with a 30 and Ben with no game above 25.
    await play(WEEK_2, [30, 10, 25, 15]);
    at(CLOSE[1]);
    const schedule = await scheduleOf(ana, base);
    expect(pairs(schedule.weeks[1])).toEqual(["playoff: (1) Team Ben v (2) Team Ana"]);
    expect(schedule.weeks[1]?.matchups[0]).toMatchObject({
      home: { score: 40 },
      away: { score: 40 },
      winner: "away",
      tiebreak: "best_game",
    });
    expect(schedule.playoffs?.champion?.name).toBe("Team Ana");
    const final = (await (
      await ana.get(`${base}/matchups/${schedule.weeks[1]?.matchups[0]?.id}`)
    ).json()) as MatchupDetail;
    expect(final).toMatchObject({
      home: { total: 40, bestGame: 25 },
      away: { total: 40, bestGame: 30 },
      winner: "away",
      tiebreak: "best_game",
    });
  });

  it("need two teams or more, and no more than the league has", async () => {
    const { ana, base } = await leagueOf(3);
    const one = await start(ana, base, WEEK_1, 3, { playoffTeams: 1 });
    expect(one.status).toBe(409);
    expect((await errorOf(one)).message).toBe("Playoffs need at least two teams.");
    const four = await start(ana, base, WEEK_1, 3, { playoffTeams: 4 });
    expect(four.status).toBe(409);
    expect((await errorOf(four)).message).toBe(
      "The league has 3 teams, so 4 cannot make the playoffs.",
    );
    expect((await start(ana, base, WEEK_1, 3, { playoffTeams: 17 })).status).toBe(400);

    // Without playoffs the season is only its regular weeks.
    const none = (await (
      await start(ana, base, WEEK_1, 3, { playoffTeams: 0, reseed: true })
    ).json()) as LeagueSchedule;
    expect(none.playoffs).toBeNull();
    expect(none.weeks).toHaveLength(3);
    expect((await standingsOf(ana, base)).playoffTeams).toBe(0);

    // Three teams: the top seed waits for the winner of the other two.
    expect((await ana.delete(`${base}/schedule`)).status).toBe(204);
    await start(ana, base, WEEK_1, 1, { playoffTeams: 3 });
    await play(WEEK_1, [30, 20, 10]);
    at(CLOSE[0]);
    const seeded = await scheduleOf(ana, base);
    expect(seeded.weeks[1]?.matchups).toHaveLength(1);
    expect(seeded.weeks[1]?.byes).toEqual([seeded.playoffs?.seeds[0]?.team]);
    // With one semifinal there is nobody to play for third.
    await play(WEEK_2, [30, 20, 10]);
    at(CLOSE[1]);
    expect((await scheduleOf(ana, base)).weeks[2]?.matchups.map((m) => m.kind)).toEqual([
      "playoff",
    ]);
  });
});

describe("the forecast", () => {
  const forecastOf = async (user: Browser, base: string) =>
    (await (await user.get(`${base}/forecast`)).json()) as WeekForecast;

  /** A game from before the season in which the guards scored these points, in order. */
  let pastGames = 0;
  async function past(points: number[]) {
    const day = `2026-11-${10 + pastGames++}`;
    const [made] = await db
      .insert(games)
      .values({
        season: 2027,
        stage: "regular",
        gameDay: day,
        startsAt: new Date(`${day}T23:00:00Z`),
        status: "final",
        homeTeamId: nbaTeam[0] as number,
        awayTeamId: nbaTeam[1] as number,
      })
      .returning({ id: games.id });
    if (!made) throw new Error("game missing");
    await db.insert(playerGameStats).values(
      points.map((scored, index) => ({
        gameId: made.id,
        playerId: guard[index] as number,
        teamId: nbaTeam[index % 2] as number,
        starter: true,
        didNotPlay: false,
        minutes: 30,
        stats: { points: scored } satisfies StatLine,
        isFinal: true,
        sourceProvider: "test",
      })),
    );
  }
  beforeEach(() => {
    pastGames = 0;
  });

  /** Ana's and Ben's chances in the week's only matchup. */
  const chances = (forecast: WeekForecast, schedule: LeagueSchedule, anaTeam: number) => {
    const [matchup] = forecast.matchups;
    const pairing = schedule.weeks
      .flatMap((week) => week.matchups)
      .find((m) => m.id === matchup?.id);
    if (!matchup || !pairing) throw new Error("matchup missing");
    return pairing.home.team.id === anaTeam
      ? [matchup.home, matchup.away]
      : [matchup.away, matchup.home];
  };

  it("expects of each team what its players have been worth, and favors the better one", async () => {
    const { ana, users, base, teamIds } = await leagueOf(2);
    await start(ana, base, WEEK_1, 3);
    for (let game = 0; game < 3; game++) await past([30, 10]);

    at("2026-11-30T18:00:00Z");
    const forecast = await forecastOf(users[1] as Browser, base);
    expect(forecast.week).toBe(WEEK_1);
    expect(forecast.teams.map((row) => [row.team.name, row.score])).toEqual([
      ["Team Ana", 0],
      ["Team Ben", 0],
    ]);
    // Each guard has one game to come and is as good as sure to play in it (19 times in 20).
    const [anaTeam, benTeam] = forecast.teams;
    expect(anaTeam?.projected).toBeCloseTo(28.5, 0);
    expect(benTeam?.projected).toBeCloseTo(9.5, 0);
    // Ben wins only when his guard plays and Ana's does not.
    const [hers, his] = chances(forecast, await scheduleOf(ana, base), teamIds[0] as number);
    expect(hers).toBeCloseTo(0.95, 1);
    expect(hers).toBeGreaterThan(0.9);
    expect((hers as number) + (his as number)).toBeCloseTo(1);
    // Asked again, it says the same.
    expect(await forecastOf(ana, base)).toEqual(forecast);

    // Once the week has closed it is about the next one.
    at(CLOSE[0]);
    expect((await forecastOf(ana, base)).week).toBe(WEEK_2);
  });

  it("takes a finished game for what it was, locked or not", async () => {
    const { ana, base, teamIds } = await leagueOf(2);
    await start(ana, base, WEEK_1, 3);
    for (let game = 0; game < 3; game++) await past([30, 10]);
    // An off night for Ana's guard and the game of his life for Ben's.
    await play(WEEK_1, [12, 40]);
    at("2026-12-02T15:00:00Z");

    const open = await forecastOf(ana, base);
    expect(open.teams.map((row) => [row.score, row.projected])).toEqual([
      [0, 12],
      [0, 40],
    ]);
    expect(chances(open, await scheduleOf(ana, base), teamIds[0] as number)).toEqual([0, 1]);

    const locked = await ana.post(`${base}/teams/${teamIds[0]}/lineup/locks`, {
      playerId: guard[0],
      gameId: tuesday[WEEK_1],
      slot: "G",
    });
    expect(locked.status).toBe(201);
    expect((await forecastOf(ana, base)).teams.map((row) => [row.score, row.projected])).toEqual([
      [12, 12],
      [0, 40],
    ]);
  });

  it("plays a game in progress to its end from what the player has done in it", async () => {
    const { ana, base, teamIds } = await leagueOf(2);
    await start(ana, base, WEEK_1, 3);
    for (let game = 0; game < 3; game++) await past([30, 10]);
    // The half on Tuesday: Ana's guard has 20 already, on a usual night of 30, and Ben's has 2.
    await db
      .update(games)
      .set({ status: "live", period: 3, clock: "12:00" })
      .where(eq(games.id, tuesday[WEEK_1] as number));
    await play(WEEK_1, [20, 2]);
    at("2026-12-02T01:15:00Z");

    const half = await forecastOf(ana, base);
    expect(half.teams.map((row) => [row.score, row.projected])).toEqual([
      [0, 35],
      [0, 7],
    ]);
    expect(chances(half, await scheduleOf(ana, base), teamIds[0] as number)).toEqual([1, 0]);

    // Late in the fourth there is little left to add.
    await db
      .update(games)
      .set({ period: 4, clock: "2:24" })
      .where(eq(games.id, tuesday[WEEK_1] as number));
    expect((await forecastOf(ana, base)).teams.map((row) => row.projected)).toEqual([21.5, 2.5]);
  });

  it("expects nothing of a player who is out", async () => {
    const { ana, base, teamIds } = await leagueOf(2);
    await start(ana, base, WEEK_1, 3);
    for (let game = 0; game < 3; game++) await past([30, 10]);
    await db.insert(playerInjuries).values({
      playerId: guard[0] as number,
      status: "out",
      rawStatus: "Out",
      sourceProvider: "test",
    });
    at("2026-11-30T18:00:00Z");
    const forecast = await forecastOf(ana, base);
    expect(forecast.teams[0]?.projected).toBe(0);
    const [hers] = chances(forecast, await scheduleOf(ana, base), teamIds[0] as number);
    expect(hers).toBeLessThan(0.05);
  });

  it("is written down when a week begins and held against how the week ended", async () => {
    const { ana, users, base } = await leagueOf(2);
    await start(ana, base, WEEK_1, 4);
    for (let game = 0; game < 3; game++) await past([30, 10]);
    const recordOf = async (user: Browser) =>
      (await (await user.get(`${base}/forecast/record`)).json()) as ForecastRecord;
    const nothing = {
      matchups: 0,
      favorites: { matchups: 0, won: 0 },
      bands: [],
      scoreError: null,
    };

    // The week the schedule was made in began with nobody there to forecast it.
    at(CLOSE[0]);
    expect(await recordOf(ana)).toEqual(nothing);
    // Week 2 went as forecast: about 28.5 against 9.5 it said, and 30 against 10 it was.
    await play(WEEK_2, [30, 10]);
    at(CLOSE[1]);
    const first = await recordOf(users[1] as Browser);
    expect(first).toMatchObject({
      matchups: 1,
      favorites: { matchups: 1, won: 1 },
      bands: [{ from: 0.9, to: 1, matchups: 1, won: 1 }],
    });
    expect(first.scoreError).toBeGreaterThan(0.5);
    expect(first.scoreError).toBeLessThan(1.5);

    // Week 3 was an upset. Its close came hours late, so week 4 began unseen and is never counted.
    await play(WEEK_3, [5, 40]);
    at("2026-12-21T19:30:00Z");
    const second = await recordOf(ana);
    expect(second).toMatchObject({
      matchups: 2,
      favorites: { matchups: 2, won: 1 },
      bands: [{ from: 0.9, to: 1, matchups: 2, won: 1 }],
    });
    await play(WEEK_4, [30, 10]);
    at(CLOSE[3]);
    expect(await recordOf(ana)).toEqual(second);

    const stranger = await signedUp("Zed");
    expect((await stranger.get(`${base}/forecast/record`)).status).toBe(404);
  });

  it("has no chances without a schedule, and is only for the league's members", async () => {
    const { ana, base } = await leagueOf(2);
    for (let game = 0; game < 3; game++) await past([30, 10]);
    at("2026-11-30T18:00:00Z");
    const forecast = await forecastOf(ana, base);
    expect(forecast.matchups).toEqual([]);
    expect(forecast.teams).toHaveLength(2);
    expect(forecast.teams[0]?.projected).toBeCloseTo(28.5, 0);

    const stranger = await signedUp("Zed");
    expect((await stranger.get(`${base}/forecast`)).status).toBe(404);
    expect((await testBrowser(app).get(`${base}/forecast`)).status).toBe(401);
  });
});
