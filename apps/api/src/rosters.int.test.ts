// Players and rosters end to end: the real app and Postgres, with a small
// made-up NBA in the tables.
import { earnsBonus, type ScoringRules, type StatLine, scoreStatLine } from "@tmmaculate/scoring";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  League,
  LeaguePlayer,
  LeaguePlayerList,
  PlayerDetail,
  RosterMove,
  TeamRoster,
} from "./contract.ts";
import { createDb } from "./db/client.ts";
import { games, playerGameStats, playerInjuries, players, teams } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { applyCorrections } from "./ingest/corrections.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService, toPositions } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { createTradeService } from "./leagues/trades.ts";
import { createWaiverService } from "./leagues/waivers.ts";
import { easternDay } from "./leagues/weeks.ts";
import { createLiveService } from "./live/index.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { TEST_ORIGIN, testBrowser } from "./testing.ts";
import { createTokenService } from "./tokens.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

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
  leagues: createLeagueService(db),
  rosters: createRosterService(db),
  lineups: createLineupService(db),
  matchups: createMatchupService(db),
  draft: createDraftService(db),
  trades: createTradeService(db),
  waivers: createWaiverService(db),
  feed: createFeedService(db),
  tokens: createTokenService(db),
  emails: createEmailSettingsService(db),
  live: createLiveService(db),
});

/** Ids of the made-up players, by first name. */
let nba: Record<"sam" | "devon" | "rory" | "kit" | "lee" | "max", number>;

/**
 * Two NBA teams and six players. This season (2027) has two regular season
 * games, one preseason game and one playoff game; last season has one game.
 * Under the default rules a point is worth 1 and a rebound 1.2.
 */
async function seedNba() {
  const [bos, det] = await db
    .insert(teams)
    .values([
      { abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ])
    .returning({ id: teams.id });
  if (!bos || !det) throw new Error("teams were not inserted");

  const inserted = await db
    .insert(players)
    .values([
      { fullName: "Sam Fixture", teamId: bos.id, position: "G" },
      { fullName: "Devon Sample", teamId: bos.id, position: "PF" },
      { fullName: "Rory Mock", teamId: det.id, position: "C" },
      { fullName: "Kit Ünreal", teamId: det.id, position: "SG" },
      { fullName: "Lee Benchwarmer", teamId: det.id, position: "F" },
      { fullName: "Max Unsigned", teamId: null, position: null },
    ])
    .returning({ id: players.id });
  const [sam, devon, rory, kit, lee, max] = inserted.map((row) => row.id);
  if (!sam || !devon || !rory || !kit || !lee || !max) throw new Error("players missing");
  nba = { sam, devon, rory, kit, lee, max };

  const game = (season: number, stage: "preseason" | "regular" | "playoffs", day: string) => ({
    season,
    stage,
    gameDay: day,
    startsAt: new Date(`${day}T00:00:00Z`),
    status: "final" as const,
    homeTeamId: bos.id,
    awayTeamId: det.id,
  });
  const [pre, first, second, playoff, lastYear] = await db
    .insert(games)
    .values([
      game(2027, "preseason", "2026-10-05"),
      game(2027, "regular", "2026-10-25"),
      game(2027, "regular", "2026-11-02"),
      game(2027, "playoffs", "2027-04-20"),
      game(2026, "regular", "2025-11-02"),
    ])
    .returning({ id: games.id });
  if (!pre || !first || !second || !playoff || !lastYear) throw new Error("games missing");

  const line = (gameId: number, playerId: number, stats: StatLine, didNotPlay = false) => ({
    gameId,
    playerId,
    teamId: playerId === sam || playerId === devon ? bos.id : det.id,
    starter: !didNotPlay,
    didNotPlay,
    minutes: didNotPlay ? 0 : 30,
    stats,
    isFinal: true,
    sourceProvider: "test",
  });
  await db.insert(playerGameStats).values([
    // Sam: 20 + 30 points over two games that count, and noise that must not.
    line(first.id, sam, { points: 20 }),
    line(second.id, sam, { points: 30 }),
    line(pre.id, sam, { points: 99 }),
    line(playoff.id, sam, { points: 99 }),
    line(lastYear.id, sam, { points: 99 }),
    // Devon: 10 points and 5 rebounds (6 fantasy points) in his one game.
    line(first.id, devon, { points: 10, rebounds: 5 }),
    // Rory played one game and sat out the other.
    line(first.id, rory, { points: 12 }),
    line(second.id, rory, {}, true),
    // Kit: more per game than Sam, less in all.
    line(second.id, kit, { points: 40 }),
  ]);

  await db.insert(playerInjuries).values({
    playerId: rory,
    status: "day_to_day",
    rawStatus: "Day-To-Day",
    sourceProvider: "test",
  });
}

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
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

/** Ana's league with Ben in it. Rosters hold three players unless `extra` says otherwise. */
async function leagueOfTwo(extra: object = {}) {
  const ana = await signedUp("Ana");
  const created = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Bricklayers",
    rosterSize: 3,
    lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
    ...extra,
  });
  expect(created.status).toBe(201);
  const league = (await created.json()) as League;
  const ben = await signedUp("Ben");
  const joined = await ben.post(`/api/v1/invites/${league.inviteCode}/join`, {
    teamName: "Airballs",
  });
  const teamsNow = ((await joined.json()) as League).teams;
  const base = `/api/v1/leagues/${league.id}`;
  return {
    ana,
    ben,
    league,
    base,
    anaTeam: `${base}/teams/${teamsNow[0]?.id}`,
    benTeam: `${base}/teams/${teamsNow[1]?.id}`,
  };
}

const add = (user: Browser, team: string, playerId: number) =>
  user.post(`${team}/players`, { playerId });
const listed = async (user: Browser, path: string) =>
  (await (await user.get(path)).json()) as LeaguePlayerList;
const names = (list: { players: LeaguePlayer[] }) => list.players.map((player) => player.name);
const detailOf = async (user: Browser, path: string) =>
  (await (await user.get(path)).json()) as PlayerDetail;
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;

describe("positions", () => {
  it("fold a data source's labels into G, F and C", () => {
    expect(["G", "PG", "sg"].map(toPositions)).toEqual([["G"], ["G"], ["G"]]);
    expect(["F", "SF", "PF"].map(toPositions)).toEqual([["F"], ["F"], ["F"]]);
    expect(toPositions("C")).toEqual(["C"]);
    expect(toPositions("F-C")).toEqual(["F", "C"]);
    expect([null, "", "UTIL"].map(toPositions)).toEqual([[], [], []]);
  });
});

describe("the player list", () => {
  it("shows each player's fantasy points for this regular season, best first", async () => {
    const { ana, base } = await leagueOfTwo();
    const list = await listed(ana, `${base}/players`);

    expect(list.total).toBe(6);
    expect(names(list)).toEqual([
      "Sam Fixture",
      "Kit Ünreal",
      "Devon Sample",
      "Rory Mock",
      "Lee Benchwarmer",
      "Max Unsigned",
    ]);
    expect(list.players[0]).toEqual({
      id: nba.sam,
      name: "Sam Fixture",
      positions: ["G"],
      nbaTeam: "BOS",
      injury: null,
      fantasyTeam: null,
      keeper: false,
      gamesPlayed: 2,
      fantasyPoints: 50,
      fantasyPointsPerGame: 25,
      // Only the lists the draft uses work this out.
      projection: null,
      claimRunsAt: null,
    });
    // 10 points and 5 rebounds at 1.2 each.
    expect(list.players[2]).toMatchObject({ positions: ["F"], fantasyPoints: 16, gamesPlayed: 1 });
    // A game sat out is not a game played.
    expect(list.players[3]).toMatchObject({
      injury: "day_to_day",
      gamesPlayed: 1,
      fantasyPointsPerGame: 12,
    });
    expect(list.players[5]).toEqual({
      id: nba.max,
      name: "Max Unsigned",
      positions: [],
      nbaTeam: null,
      injury: null,
      fantasyTeam: null,
      keeper: false,
      gamesPlayed: 0,
      fantasyPoints: 0,
      fantasyPointsPerGame: null,
      projection: null,
      claimRunsAt: null,
    });
  });

  it("scores with the league's own rules", async () => {
    const { ana, base } = await leagueOfTwo({
      scoringRules: { weights: { points: 0.5, rebounds: 2 }, bonuses: [] },
    });
    const list = await listed(ana, `${base}/players`);
    const devon = list.players.find((player) => player.id === nba.devon);
    expect(devon?.fantasyPoints).toBe(15);
    expect(list.players.find((player) => player.id === nba.sam)?.fantasyPoints).toBe(25);
  });

  it("adds each bonus once for every game that earned it", async () => {
    const { ana, base, anaTeam } = await leagueOfTwo({
      scoringRules: {
        weights: { points: 1, rebounds: 1.2 },
        bonuses: [
          {
            name: "40-point game",
            points: 4,
            required: 1,
            conditions: [{ stat: "points", atLeast: 40 }],
          },
          {
            name: "Ten and five",
            points: 3,
            required: 2,
            conditions: [
              { stat: "points", atLeast: 10 },
              { stat: "rebounds", atLeast: 5 },
            ],
          },
          {
            name: "Twenty of something",
            points: 1.5,
            required: 1,
            conditions: [
              { stat: "points", atLeast: 20 },
              { stat: "rebounds", atLeast: 20 },
            ],
          },
        ],
      },
    });
    const list = await listed(ana, `${base}/players`);
    const points = (id: number) => list.players.find((player) => player.id === id)?.fantasyPoints;

    // Sam scored 20 and 30: "twenty of something" twice. His 99-point games
    // outside this regular season earn nothing.
    expect(points(nba.sam)).toBe(53);
    // Kit's 40: the 40-point game and "twenty of something".
    expect(points(nba.kit)).toBe(45.5);
    // Devon's 10 and 5: 16 for the stats and "ten and five".
    expect(points(nba.devon)).toBe(19);
    // Rory's 12 points earn no bonus, and neither does the game he sat out.
    expect(points(nba.rory)).toBe(12);
    expect(points(nba.max)).toBe(0);
    expect(names(list).slice(0, 2)).toEqual(["Sam Fixture", "Kit Ünreal"]);

    await add(ana, anaTeam, nba.kit);
    const roster = (await (await ana.get(anaTeam)).json()) as TeamRoster;
    expect(roster.players[0]).toMatchObject({ name: "Kit Ünreal", fantasyPoints: 45.5 });
  });

  it("gives a bonus for staying under a mark to those who played, and scores missed free throws", async () => {
    // Kit went 7 of 10 at the line in his 40-point game.
    await db
      .update(playerGameStats)
      .set({ stats: { points: 40, freeThrowsMade: 7, freeThrowsAttempted: 10 } })
      .where(sql`${playerGameStats.playerId} = ${nba.kit}`);

    const { ana, base } = await leagueOfTwo({
      scoringRules: {
        weights: { points: 1, freeThrowsMissed: -0.5 },
        bonuses: [
          {
            name: "Careful",
            points: 2,
            required: 1,
            conditions: [{ stat: "turnovers", atMost: 1 }],
          },
        ],
      },
    });
    const list = await listed(ana, `${base}/players`);
    const points = (id: number) => list.players.find((player) => player.id === id)?.fantasyPoints;

    // Rory played one game without a turnover. The one he sat out had none
    // either, and earns nothing.
    expect(points(nba.rory)).toBe(14);
    // Sam's two games: 50 points and the bonus twice.
    expect(points(nba.sam)).toBe(54);
    // Kit: 40, less 1.5 for three misses, and the bonus.
    expect(points(nba.kit)).toBe(40.5);
    // Nobody is careful for never having played.
    expect(points(nba.max)).toBe(0);

    const page = await detailOf(ana, `${base}/players/${nba.rory}`);
    expect(page.seasons[0]).toMatchObject({ gamesPlayed: 1, fantasyPoints: 14 });
    expect(page.games.map((game) => [game.played, game.fantasyPoints])).toEqual([
      [false, 0],
      [true, 14],
    ]);
    expect((await detailOf(ana, `${base}/players/${nba.kit}`)).games[0]).toMatchObject({
      fantasyPoints: 40.5,
    });
  });

  it("agrees with scoring every game on its own", async () => {
    const rules: ScoringRules = {
      weights: { points: 1, rebounds: 1.2, assists: 1.5, freeThrowsMissed: -0.75 },
      bonuses: [
        ...[2, 3].map((required) => ({
          name: `${required} of three`,
          points: required,
          required,
          conditions: [
            { stat: "points" as const, atLeast: 10 },
            { stat: "rebounds" as const, atLeast: 10 },
            { stat: "assists" as const, atLeast: 10 },
          ],
        })),
        {
          name: "Careful",
          points: 1.25,
          required: 1,
          conditions: [{ stat: "turnovers", atMost: 1 }],
        },
        {
          name: "Perfect at the line",
          points: 2.5,
          required: 2,
          conditions: [
            { stat: "freeThrowsAttempted", atLeast: 4 },
            { stat: "freeThrowsMissed", atMost: 0 },
          ],
        },
      ],
    };
    // Twelve more games for Lee, around the thresholds.
    const [team] = await db.select({ id: teams.id }).from(teams).limit(1);
    if (!team) throw new Error("no team");
    const lines: StatLine[] = [];
    for (let i = 0; i < 12; i++) {
      const attempted = 2 + (i % 5);
      lines.push({
        points: 8 + (i % 5),
        rebounds: 7 + ((i * 3) % 6),
        assists: 6 + ((i * 5) % 7),
        turnovers: i % 4,
        freeThrowsAttempted: attempted,
        freeThrowsMade: attempted - (i % 3),
      });
    }
    // Some of them stay under each mark and some do not.
    for (const name of ["Careful", "Perfect at the line"]) {
      const bonus = rules.bonuses.find((one) => one.name === name);
      if (!bonus) throw new Error(`no bonus ${name}`);
      const earned = lines.filter((one) => earnsBonus(one, bonus)).length;
      expect(earned, name).toBeGreaterThan(0);
      expect(earned, name).toBeLessThan(lines.length);
    }
    const added = await db
      .insert(games)
      .values(
        lines.map((_, i) => ({
          season: 2027,
          stage: "regular" as const,
          gameDay: `2026-12-${String(i + 1).padStart(2, "0")}`,
          startsAt: new Date(`2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`),
          status: "final" as const,
          homeTeamId: team.id,
          awayTeamId: team.id,
        })),
      )
      .returning({ id: games.id });
    await db.insert(playerGameStats).values(
      added.map((game, i) => ({
        gameId: game.id,
        playerId: nba.lee,
        teamId: team.id,
        starter: true,
        didNotPlay: false,
        minutes: 30,
        stats: lines[i] ?? {},
        isFinal: true,
        sourceProvider: "test",
      })),
    );

    const { ana, base } = await leagueOfTwo({ scoringRules: rules });
    const list = await listed(ana, `${base}/players`);
    const lee = list.players.find((player) => player.id === nba.lee);
    const hundredths = lines.reduce((sum, l) => sum + Math.round(scoreStatLine(l, rules) * 100), 0);
    expect(lee?.gamesPlayed).toBe(12);
    expect(lee?.fantasyPoints).toBe(hundredths / 100);
    // His own page adds the season up a third way, and lists the games.
    const page = await detailOf(ana, `${base}/players/${nba.lee}`);
    expect(page.seasons[0]).toMatchObject({ gamesPlayed: 12, fantasyPoints: hundredths / 100 });
    expect(page.games.reduce((sum, game) => sum + Math.round(game.fantasyPoints * 100), 0)).toBe(
      hundredths,
    );
    // The made-up games do earn bonuses, or this would prove little.
    const plain = lines.reduce(
      (sum, l) => sum + Math.round(scoreStatLine(l, { ...rules, bonuses: [] }) * 100),
      0,
    );
    expect(hundredths).toBeGreaterThan(plain + 500);
  });

  it("searches by name without minding accents, and filters by position", async () => {
    const { ana, base } = await leagueOfTwo();
    expect(names(await listed(ana, `${base}/players?search=unreal`))).toEqual(["Kit Ünreal"]);
    expect(names(await listed(ana, `${base}/players?search=SAM`))).toEqual([
      "Sam Fixture",
      "Devon Sample",
    ]);
    expect(names(await listed(ana, `${base}/players?position=G`))).toEqual([
      "Sam Fixture",
      "Kit Ünreal",
    ]);
    expect(names(await listed(ana, `${base}/players?position=C`))).toEqual(["Rory Mock"]);

    // A player listed at two positions has both, and is found under each.
    await db.update(players).set({ position: "F-C" }).where(sql`${players.id} = ${nba.devon}`);
    const centers = await listed(ana, `${base}/players?position=C`);
    expect(names(centers)).toEqual(["Devon Sample", "Rory Mock"]);
    expect(centers.players[0]?.positions).toEqual(["F", "C"]);
    expect(names(await listed(ana, `${base}/players?position=F`))).toContain("Devon Sample");
  });

  it("sorts by average or name, and pages", async () => {
    const { ana, base } = await leagueOfTwo();
    expect(names(await listed(ana, `${base}/players?sort=average`)).slice(0, 2)).toEqual([
      "Kit Ünreal",
      "Sam Fixture",
    ]);
    expect(names(await listed(ana, `${base}/players?sort=name`))[0]).toBe("Devon Sample");

    const page = await listed(ana, `${base}/players?limit=2&offset=2`);
    expect(page.total).toBe(6);
    expect(names(page)).toEqual(["Devon Sample", "Rory Mock"]);
    expect((await ana.get(`${base}/players?limit=500`)).status).toBe(400);
  });

  it("says who has whom, and can show only free agents or only rostered players", async () => {
    const { ana, ben, base, anaTeam } = await leagueOfTwo();
    await add(ana, anaTeam, nba.sam);

    const all = await listed(ben, `${base}/players`);
    expect(all.players[0]?.fantasyTeam).toMatchObject({ name: "Bricklayers" });
    expect(names(await listed(ben, `${base}/players?availability=rostered`))).toEqual([
      "Sam Fixture",
    ]);
    const free = await listed(ben, `${base}/players?availability=available`);
    expect(free.total).toBe(5);
    expect(names(free)).not.toContain("Sam Fixture");
  });

  it("is only for people in the league", async () => {
    const { base } = await leagueOfTwo();
    const cy = await signedUp("Cy");
    expect((await cy.get(`${base}/players`)).status).toBe(404);
    expect((await testBrowser(app).get(`${base}/players`)).status).toBe(401);
  });
});

describe("a player's page", () => {
  it("adds up his regular seasons and lists the latest one's games, newest first", async () => {
    const { ana, base } = await leagueOfTwo();
    const sam = await detailOf(ana, `${base}/players/${nba.sam}`);

    expect(sam.player).toMatchObject({
      id: nba.sam,
      name: "Sam Fixture",
      nbaTeam: "BOS",
      fantasyTeam: null,
      gamesPlayed: 2,
      fantasyPoints: 50,
      // Fifty points in two games that count three times, 99 in one that counts twice.
      projection: { pointsPerGame: 43.5, games: 3, draftPick: null },
    });
    expect(sam.seasons).toEqual([
      {
        season: 2027,
        gamesPlayed: 2,
        minutes: 60,
        totals: { points: 50 },
        fantasyPoints: 50,
        fantasyPointsPerGame: 25,
      },
      {
        season: 2026,
        gamesPlayed: 1,
        minutes: 30,
        totals: { points: 99 },
        fantasyPoints: 99,
        fantasyPointsPerGame: 99,
      },
    ]);
    expect(sam.season).toBe(2027);
    // Every kind of game is listed, though only the regular ones are added up.
    expect(sam.games.map((game) => [game.day, game.stage, game.fantasyPoints])).toEqual([
      ["2027-04-20", "playoffs", 99],
      ["2026-11-02", "regular", 30],
      ["2026-10-25", "regular", 20],
      ["2026-10-05", "preseason", 99],
    ]);
    expect(sam.games[1]).toMatchObject({
      opponent: "DET",
      home: true,
      status: "final",
      played: true,
      minutes: 30,
      stats: { points: 30 },
    });
    expect(sam.jersey).toBeNull();
    expect(sam.injury).toBeNull();
  });

  it("lists another season's games when asked", async () => {
    const { ana, base } = await leagueOfTwo();
    const sam = await detailOf(ana, `${base}/players/${nba.sam}?season=2026`);
    expect(sam.season).toBe(2026);
    expect(sam.games.map((game) => game.day)).toEqual(["2025-11-02"]);
    // The seasons are the same whichever one is listed.
    expect(sam.seasons.map((season) => season.season)).toEqual([2027, 2026]);

    const none = await detailOf(ana, `${base}/players/${nba.sam}?season=2020`);
    expect(none.season).toBe(2020);
    expect(none.games).toEqual([]);
  });

  it("scores with the league's rules, and shows a game sat out and the other team's side", async () => {
    await db.update(games).set({ homeScore: 101, awayScore: 99 });
    await db
      .update(playerInjuries)
      .set({ comment: "Sore knee.", expectedReturn: "2026-12-10" })
      .where(sql`${playerInjuries.playerId} = ${nba.rory}`);
    await db.update(players).set({ jersey: "15" }).where(sql`${players.id} = ${nba.rory}`);
    const { ana, base } = await leagueOfTwo({
      scoringRules: { weights: { points: 0.5 }, bonuses: [] },
    });
    const rory = await detailOf(ana, `${base}/players/${nba.rory}`);

    expect(rory.jersey).toBe("15");
    expect(rory.injury).toEqual({
      status: "day_to_day",
      comment: "Sore knee.",
      expectedReturn: "2026-12-10",
    });
    expect(rory.seasons).toEqual([
      {
        season: 2027,
        gamesPlayed: 1,
        minutes: 30,
        totals: { points: 12 },
        fantasyPoints: 6,
        fantasyPointsPerGame: 6,
      },
    ]);
    expect(rory.games).toHaveLength(2);
    expect(rory.games[0]).toMatchObject({ day: "2026-11-02", played: false, fantasyPoints: 0 });
    // Detroit was the away team and lost by two.
    expect(rory.games[1]).toMatchObject({
      opponent: "BOS",
      home: false,
      teamScore: 99,
      opponentScore: 101,
      played: true,
      fantasyPoints: 6,
    });
  });

  it("lists his NBA team's next games, soonest first", async () => {
    const [bos, det] = await db.select({ id: teams.id }).from(teams).orderBy(teams.id);
    const [nyk] = await db
      .insert(teams)
      .values({ abbreviation: "NYK", location: "New York", name: "Knicks" })
      .returning({ id: teams.id });
    if (!bos || !det || !nyk) throw new Error("teams missing");
    const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const coming = (
      days: number,
      homeTeamId: number,
      awayTeamId: number,
      status: "scheduled" | "postponed" = "scheduled",
    ) => ({
      season: 2027,
      stage: "regular" as const,
      gameDay: easternDay(inDays(days)),
      startsAt: inDays(days),
      status,
      homeTeamId,
      awayTeamId,
    });
    await db.insert(games).values([
      coming(3, nyk.id, bos.id),
      coming(1, bos.id, det.id),
      // Not Boston's, and one that is off.
      coming(2, det.id, nyk.id),
      coming(4, bos.id, nyk.id, "postponed"),
    ]);
    const { ana, base } = await leagueOfTwo();

    const sam = await detailOf(ana, `${base}/players/${nba.sam}`);
    expect(sam.upcoming.map((game) => [game.opponent, game.home, game.status])).toEqual([
      ["DET", true, "scheduled"],
      ["NYK", false, "scheduled"],
    ]);
    expect(sam.upcoming[0]?.day).toBe(easternDay(inDays(1)));
    // Games that have not been played are not among the ones he played.
    expect(sam.games).toHaveLength(4);

    const max = await detailOf(ana, `${base}/players/${nba.max}`);
    expect(max.upcoming).toEqual([]);
    expect(max.seasons).toEqual([]);
    expect(max.player).toMatchObject({ nbaTeam: null, gamesPlayed: 0, projection: null });
  });

  it("stops at ten games to come", async () => {
    const [bos, det] = await db.select({ id: teams.id }).from(teams).orderBy(teams.id);
    if (!bos || !det) throw new Error("teams missing");
    await db.insert(games).values(
      Array.from({ length: 12 }, (_, i) => {
        const startsAt = new Date(Date.now() + (i + 1) * 24 * 60 * 60 * 1000);
        return {
          season: 2027,
          stage: "regular" as const,
          gameDay: easternDay(startsAt),
          startsAt,
          status: "scheduled" as const,
          homeTeamId: bos.id,
          awayTeamId: det.id,
        };
      }),
    );
    const { ana, base } = await leagueOfTwo();
    expect((await detailOf(ana, `${base}/players/${nba.kit}`)).upcoming).toHaveLength(10);
  });

  it("says who has him, and when a claim for him would be settled", async () => {
    const { ana, ben, base, anaTeam } = await leagueOfTwo();
    await add(ana, anaTeam, nba.sam);
    const held = await detailOf(ben, `${base}/players/${nba.sam}`);
    expect(held.player.fantasyTeam).toMatchObject({ name: "Bricklayers" });
    expect(held.player.claimRunsAt).toBeNull();

    // Dropped, he is on waivers, as the list of players says too.
    await ana.delete(`${anaTeam}/players/${nba.sam}`);
    const dropped = await detailOf(ben, `${base}/players/${nba.sam}`);
    const list = await listed(ben, `${base}/players?search=fixture`);
    expect(dropped.player.fantasyTeam).toBeNull();
    expect(dropped.player.claimRunsAt).not.toBeNull();
    expect(dropped.player.claimRunsAt).toBe(list.players[0]?.claimRunsAt);
  });

  it("is only for people in the league, and only for players there are", async () => {
    const { ana, base } = await leagueOfTwo();
    const missing = await ana.get(`${base}/players/999999`);
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).message).toBe("No such player.");
    expect((await ana.get(`${base}/players/${nba.sam}?season=soon`)).status).toBe(400);

    const cy = await signedUp("Cy");
    expect((await cy.get(`${base}/players/${nba.sam}`)).status).toBe(404);
    expect((await testBrowser(app).get(`${base}/players/${nba.sam}`)).status).toBe(401);
  });
});

describe("a player's positions in a league", () => {
  const setPositions = (user: Browser, base: string, playerId: number, positions: unknown) =>
    user.put(`${base}/players/${playerId}/positions`, { positions });

  it("are the commissioner's to set, in place of the data source's", async () => {
    const { ana, ben, base } = await leagueOfTwo();
    // The data source calls Devon a power forward.
    const before = await detailOf(ana, `${base}/players/${nba.devon}`);
    expect(before).toMatchObject({
      player: { positions: ["F"] },
      defaultPositions: ["F"],
      positionsSet: false,
    });

    const res = await setPositions(ana, base, nba.devon, ["C", "F"]);
    expect(res.status).toBe(200);
    expect((await res.json()) as PlayerDetail).toMatchObject({
      player: { name: "Devon Sample", positions: ["C", "F"] },
      defaultPositions: ["F"],
      positionsSet: true,
    });

    // Everyone in the league sees him that way, wherever players are listed.
    expect(names(await listed(ben, `${base}/players?position=C`))).toEqual([
      "Devon Sample",
      "Rory Mock",
    ]);
    expect((await detailOf(ben, `${base}/players/${nba.devon}`)).player.positions).toEqual([
      "C",
      "F",
    ]);
    // Set again, it is replaced.
    expect((await setPositions(ana, base, nba.devon, ["C"])).status).toBe(200);
    expect(names(await listed(ben, `${base}/players?position=F`))).not.toContain("Devon Sample");
  });

  it("go back to the data source's when the commissioner says so", async () => {
    const { ana, base } = await leagueOfTwo();
    await setPositions(ana, base, nba.devon, ["C"]);

    const res = await setPositions(ana, base, nba.devon, null);
    expect(res.status).toBe(200);
    expect((await res.json()) as PlayerDetail).toMatchObject({
      player: { positions: ["F"] },
      positionsSet: false,
    });
    // Going back when there is nothing to go back from is no error.
    expect((await setPositions(ana, base, nba.devon, null)).status).toBe(200);
  });

  it("give a position to a player the data source has none for", async () => {
    const { ana, base } = await leagueOfTwo();
    expect((await setPositions(ana, base, nba.max, ["G", "F"])).status).toBe(200);
    expect(await detailOf(ana, `${base}/players/${nba.max}`)).toMatchObject({
      player: { positions: ["G", "F"] },
      defaultPositions: [],
      positionsSet: true,
    });
  });

  it("are one league's own", async () => {
    const { ana, base } = await leagueOfTwo();
    await setPositions(ana, base, nba.devon, ["C"]);
    const other = await ana.post("/api/v1/leagues", { name: "Another", teamName: "Second" });
    const { id } = (await other.json()) as League;
    const there = await detailOf(ana, `/api/v1/leagues/${id}/players/${nba.devon}`);
    expect(there).toMatchObject({ player: { positions: ["F"] }, positionsSet: false });
  });

  it("are refused from anyone else, and when they make no sense", async () => {
    const { ana, ben, base } = await leagueOfTwo();
    const notMine = await setPositions(ben, base, nba.devon, ["C"]);
    expect(notMine.status).toBe(403);
    expect((await errorOf(notMine)).message).toBe("Only the commissioner can do that.");
    const cy = await signedUp("Cy");
    expect((await setPositions(cy, base, nba.devon, ["C"])).status).toBe(404);
    expect((await setPositions(testBrowser(app), base, nba.devon, ["C"])).status).toBe(401);

    for (const bad of [[], ["G", "G"], ["PG"], ["G", "F", "C", "G"], "C", undefined]) {
      expect((await setPositions(ana, base, nba.devon, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const missing = await setPositions(ana, base, 999999, ["C"]);
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).message).toBe("No such player.");
    expect((await detailOf(ana, `${base}/players/${nba.devon}`)).positionsSet).toBe(false);
  });
});

describe("a player's positions on our own list", () => {
  it("replace the data source's in every league", async () => {
    // Capitals and accents in the name do not matter.
    expect(await applyCorrections(db, { "devon sample": "C", "Kit Unreal": "G-F" })).toBe(2);
    const { ana, base } = await leagueOfTwo();

    expect(await detailOf(ana, `${base}/players/${nba.devon}`)).toMatchObject({
      player: { positions: ["C"] },
      defaultPositions: ["C"],
      positionsSet: false,
    });
    const centers = await listed(ana, `${base}/players?position=C`);
    expect(centers.players.map((player) => player.name).sort()).toEqual([
      "Devon Sample",
      "Rory Mock",
    ]);
    const forwards = await listed(ana, `${base}/players?position=F`);
    expect(forwards.players.map((player) => player.name).sort()).toEqual([
      "Kit Ünreal",
      "Lee Benchwarmer",
    ]);
  });

  it("give way to a commissioner's, who goes back to them and not to the data source's", async () => {
    await applyCorrections(db, { "Devon Sample": "F-C" });
    const { ana, base } = await leagueOfTwo();
    const positions = (value: unknown) =>
      ana.put(`${base}/players/${nba.devon}/positions`, { positions: value });

    expect((await positions(["G"])).status).toBe(200);
    expect(await detailOf(ana, `${base}/players/${nba.devon}`)).toMatchObject({
      player: { positions: ["G"] },
      defaultPositions: ["F", "C"],
      positionsSet: true,
    });

    expect((await positions(null)).status).toBe(200);
    expect(await detailOf(ana, `${base}/players/${nba.devon}`)).toMatchObject({
      player: { positions: ["F", "C"] },
      positionsSet: false,
    });
  });

  it("end when he is taken off the list, and change when his line does", async () => {
    await applyCorrections(db, { "Devon Sample": "C", "Sam Fixture": "G-F" });
    // The same list again changes nobody.
    expect(await applyCorrections(db, { "Devon Sample": "C", "Sam Fixture": "G-F" })).toBe(0);
    expect(await applyCorrections(db, { "Sam Fixture": "F-G" })).toBe(2);

    const { ana, base } = await leagueOfTwo();
    expect((await detailOf(ana, `${base}/players/${nba.devon}`)).player.positions).toEqual(["F"]);
    expect((await detailOf(ana, `${base}/players/${nba.sam}`)).player.positions).toEqual([
      "F",
      "G",
    ]);
  });
});

describe("adding and dropping", () => {
  it("puts a free agent on your team and takes him off again", async () => {
    const { ana, league, anaTeam } = await leagueOfTwo();

    const added = await add(ana, anaTeam, nba.sam);
    expect(added.status).toBe(201);
    const roster = (await added.json()) as TeamRoster;
    expect(roster).toMatchObject({
      leagueId: league.id,
      name: "Bricklayers",
      owner: { name: "Ana" },
      rosterSize: 3,
    });
    expect(names(roster)).toEqual(["Sam Fixture"]);
    expect(roster.players[0]?.fantasyPoints).toBe(50);

    const dropped = await ana.delete(`${anaTeam}/players/${nba.sam}`);
    expect(dropped.status).toBe(200);
    expect(names((await dropped.json()) as TeamRoster)).toEqual([]);
    expect((await ana.delete(`${anaTeam}/players/${nba.sam}`)).status).toBe(404);
  });

  it("lists a team's players best first, to anyone in the league", async () => {
    const { ana, ben, anaTeam } = await leagueOfTwo();
    await add(ana, anaTeam, nba.rory);
    await add(ana, anaTeam, nba.sam);

    const seen = (await (await ben.get(anaTeam)).json()) as TeamRoster;
    expect(names(seen)).toEqual(["Sam Fixture", "Rory Mock"]);
    const league = (await (await ben.get(`/api/v1/leagues/${seen.leagueId}`)).json()) as League;
    expect(league.teams.map((team) => team.playerCount)).toEqual([2, 0]);
    expect(league.rosterSize).toBe(3);
  });

  it("gives a player to whoever adds him first", async () => {
    const { ana, ben, anaTeam, benTeam } = await leagueOfTwo();
    expect((await add(ana, anaTeam, nba.sam)).status).toBe(201);

    const second = await add(ben, benTeam, nba.sam);
    expect(second.status).toBe(409);
    expect((await errorOf(second)).message).toBe("Sam Fixture is already on Bricklayers.");
    expect((await errorOf(await add(ana, anaTeam, nba.sam))).message).toBe(
      "Sam Fixture is already on this team.",
    );
  });

  it("lets only one of two teams get a player they add at the same moment", async () => {
    const { ana, ben, anaTeam, benTeam } = await leagueOfTwo();
    const results = await Promise.all([add(ana, anaTeam, nba.kit), add(ben, benTeam, nba.kit)]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it("stops at the league's roster size", async () => {
    const { ana, anaTeam } = await leagueOfTwo();
    for (const id of [nba.sam, nba.devon, nba.rory]) {
      expect((await add(ana, anaTeam, id)).status).toBe(201);
    }
    const fourth = await add(ana, anaTeam, nba.kit);
    expect(fourth.status).toBe(409);
    expect((await errorOf(fourth)).message).toBe(
      "Bricklayers has 3 players, the most this league allows. Drop one first.",
    );

    await ana.delete(`${anaTeam}/players/${nba.devon}`);
    expect((await add(ana, anaTeam, nba.kit)).status).toBe(201);
  });

  it("keeps the same player available in another league", async () => {
    const { ana, anaTeam } = await leagueOfTwo();
    await add(ana, anaTeam, nba.sam);

    const other = await ana.post("/api/v1/leagues", {
      name: "Second League",
      teamName: "Reserves",
    });
    const league = (await other.json()) as League;
    const team = `/api/v1/leagues/${league.id}/teams/${league.teams[0]?.id}`;
    expect((await add(ana, team, nba.sam)).status).toBe(201);
    // And a team cannot be reached through a league it is not in.
    const { leagueId } = (await (await ana.get(anaTeam)).json()) as TeamRoster;
    const mixed = `/api/v1/leagues/${leagueId}/teams/${league.teams[0]?.id}`;
    expect((await add(ana, mixed, nba.kit)).status).toBe(404);
  });

  it("lets the commissioner, and nobody else, change someone else's roster", async () => {
    const { ana, ben, anaTeam, benTeam } = await leagueOfTwo();

    expect((await add(ben, anaTeam, nba.sam)).status).toBe(403);
    expect((await add(ana, benTeam, nba.sam)).status).toBe(201);
    expect((await ben.delete(`${benTeam}/players/${nba.sam}`)).status).toBe(200);

    await add(ana, anaTeam, nba.kit);
    expect((await ben.delete(`${anaTeam}/players/${nba.kit}`)).status).toBe(403);
    await add(ben, benTeam, nba.rory);
    expect((await ana.delete(`${benTeam}/players/${nba.rory}`)).status).toBe(200);
  });

  it("refuses players and teams that do not exist, outsiders, and other sites", async () => {
    const { ana, base, anaTeam } = await leagueOfTwo();
    expect((await add(ana, anaTeam, 9999)).status).toBe(404);
    expect((await add(ana, `${base}/teams/9999`, nba.sam)).status).toBe(404);
    expect((await ana.post(`${anaTeam}/players`, { playerId: "sam" })).status).toBe(400);

    const cy = await signedUp("Cy");
    expect((await add(cy, anaTeam, nba.sam)).status).toBe(404);
    expect((await cy.get(anaTeam)).status).toBe(404);
    expect((await add(testBrowser(app), anaTeam, nba.sam)).status).toBe(401);

    const crossSite = await ana.postFrom("https://evil.example", `${anaTeam}/players`, {
      playerId: nba.sam,
    });
    expect(crossSite.status).toBe(403);
  });
});

describe("the league's history of moves", () => {
  it("lists adds and drops, newest first, and marks the commissioner's", async () => {
    const { ana, ben, base, anaTeam, benTeam } = await leagueOfTwo();
    await add(ana, anaTeam, nba.sam);
    await add(ana, benTeam, nba.kit);
    await ben.delete(`${benTeam}/players/${nba.kit}`);

    const { moves } = (await (await ben.get(`${base}/moves`)).json()) as { moves: RosterMove[] };
    expect(
      moves.map((move) => [move.kind, move.teamName, move.player.name, move.byCommissioner]),
    ).toEqual([
      ["drop", "Airballs", "Kit Ünreal", false],
      ["add", "Airballs", "Kit Ünreal", true],
      ["add", "Bricklayers", "Sam Fixture", false],
    ]);
    expect(Number.isNaN(Date.parse(moves[0]?.at ?? ""))).toBe(false);

    const latest = (await (await ben.get(`${base}/moves?limit=1`)).json()) as {
      moves: RosterMove[];
    };
    expect(latest.moves).toHaveLength(1);
    expect((await (await signedUp("Cy")).get(`${base}/moves`)).status).toBe(404);
  });

  it("outlives a team that leaves, whose players become free agents", async () => {
    const { ana, ben, base, benTeam } = await leagueOfTwo();
    await add(ben, benTeam, nba.sam);

    expect((await ben.delete(benTeam)).status).toBe(204);

    const free = await listed(ana, `${base}/players?availability=available`);
    expect(names(free)).toContain("Sam Fixture");
    const { moves } = (await (await ana.get(`${base}/moves`)).json()) as { moves: RosterMove[] };
    expect(moves.map((move) => [move.kind, move.teamName])).toEqual([["add", "Airballs"]]);
  });
});

describe("the roster size setting", () => {
  it("defaults to 13 and can be changed by the commissioner", async () => {
    const { ana, ben, base } = await leagueOfTwo({ rosterSize: undefined });
    expect(((await (await ana.get(base)).json()) as League).rosterSize).toBe(13);

    expect((await ben.patch(base, { rosterSize: 5 })).status).toBe(403);
    const changed = await ana.patch(base, { rosterSize: 5 });
    expect(((await changed.json()) as League).rosterSize).toBe(5);
    expect((await ana.patch(base, { rosterSize: 0 })).status).toBe(400);
    expect((await ana.patch(base, { rosterSize: 31 })).status).toBe(400);
  });

  it("cannot go below the players a team already has", async () => {
    const { ana, ben, base, anaTeam, benTeam } = await leagueOfTwo();
    await add(ana, anaTeam, nba.sam);
    await add(ben, benTeam, nba.kit);
    await add(ben, benTeam, nba.rory);

    const res = await ana.patch(base, { rosterSize: 1 });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).message).toBe(
      "Airballs has 2 players. Drop some before making rosters smaller.",
    );
    // A smaller roster needs a lineup that still fits in it.
    expect((await ana.patch(base, { rosterSize: 2 })).status).toBe(409);
    const smaller = { rosterSize: 2, lineupSlots: { G: 1, F: 1, C: 0, UTIL: 0 } };
    expect((await ana.patch(base, smaller)).status).toBe(200);
  });
});
