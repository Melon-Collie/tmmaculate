// Lineups end to end: the real app and Postgres, a small made-up NBA, and a
// clock the tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type { League, LeagueScores, TeamLineup } from "./contract.ts";
import { createDb } from "./db/client.ts";
import { games, leagueWeeks, lineupLocks, playerGameStats, players, teams } from "./db/schema.ts";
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

/** The week of Monday 30 November 2026. It closes on 7 December at noon Eastern, 17:00 UTC. */
const WEEK = "2026-11-30";
/** Leagues in these tests are made the day before, in the week of 23 November. */
const WEEK_BEFORE = "2026-11-23";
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

let nba: Record<"sam" | "gil" | "devon" | "rory" | "kit" | "lee" | "max", number>;
let game: Record<"monday" | "wednesday" | "saturday" | "nextTuesday", number>;
let bos: number;
let det: number;

/**
 * Boston: Sam (G), Gil (G), Devon (F). Detroit: Rory (C), Kit (G), Lee (F).
 * Max has no team. Boston plays Detroit on Monday and Saturday of the week,
 * Boston alone plays again on Wednesday (against Los Angeles), and both play
 * the Tuesday after. Every game tips off at 7 pm Eastern, midnight UTC.
 */
async function seedNba() {
  const inserted = await db
    .insert(teams)
    .values([
      { abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { abbreviation: "DET", location: "Detroit", name: "Pistons" },
      { abbreviation: "LAL", location: "Los Angeles", name: "Lakers" },
    ])
    .returning({ id: teams.id });
  const [b, d, l] = inserted.map((row) => row.id);
  if (!b || !d || !l) throw new Error("teams missing");
  bos = b;
  det = d;

  const people = await db
    .insert(players)
    .values([
      { fullName: "Sam Fixture", teamId: bos, position: "G" },
      { fullName: "Gil Standin", teamId: bos, position: "PG" },
      { fullName: "Devon Sample", teamId: bos, position: "PF" },
      { fullName: "Rory Mock", teamId: det, position: "C" },
      { fullName: "Kit Unreal", teamId: det, position: "SG" },
      { fullName: "Lee Benchwarmer", teamId: det, position: "F" },
      { fullName: "Max Unsigned", teamId: null, position: null },
    ])
    .returning({ id: players.id });
  const [sam, gil, devon, rory, kit, lee, max] = people.map((row) => row.id);
  if (!sam || !gil || !devon || !rory || !kit || !lee || !max) throw new Error("players missing");
  nba = { sam, gil, devon, rory, kit, lee, max };

  const scheduled = (day: string, home: number, away: number) => ({
    season: 2027,
    stage: "regular" as const,
    gameDay: day,
    // 7 pm Eastern is midnight UTC on the next day.
    startsAt: new Date(new Date(`${day}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000),
    status: "scheduled" as const,
    homeTeamId: home,
    awayTeamId: away,
  });
  const made = await db
    .insert(games)
    .values([
      scheduled("2026-11-30", bos, det),
      scheduled("2026-12-02", l, bos),
      scheduled("2026-12-05", det, bos),
      scheduled("2026-12-08", bos, det),
    ])
    .returning({ id: games.id });
  const [monday, wednesday, saturday, nextTuesday] = made.map((row) => row.id);
  if (!monday || !wednesday || !saturday || !nextTuesday) throw new Error("games missing");
  game = { monday, wednesday, saturday, nextTuesday };
}

/** Ends a game with these players' stat lines. `null` is a player who sat it out. */
async function finish(gameId: number, lines: Record<number, StatLine | null>) {
  await db.update(games).set({ status: "final" }).where(eq(games.id, gameId));
  const rows = Object.entries(lines).map(([playerId, stats]) => ({
    gameId,
    playerId: Number(playerId),
    teamId: [nba.sam, nba.gil, nba.devon].includes(Number(playerId)) ? bos : det,
    starter: stats !== null,
    didNotPlay: stats === null,
    minutes: stats === null ? 0 : 30,
    stats: stats ?? {},
    isFinal: true,
    sourceProvider: "test",
  }));
  if (rows.length > 0) await db.insert(playerGameStats).values(rows);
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

/**
 * Ana's league with Ben in it, made the Sunday before the week. Ana has Sam,
 * Gil, Devon and Rory; Ben has Kit and Lee.
 */
async function leagueOfTwo(extra: object = {}) {
  const ana = await signedUp("Ana");
  const created = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Bricklayers",
    // These tests move players between teams by dropping and adding them.
    waivers: "none",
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
  const anaTeam = `${base}/teams/${teamsNow[0]?.id}`;
  const benTeam = `${base}/teams/${teamsNow[1]?.id}`;
  for (const id of [nba.sam, nba.gil, nba.devon, nba.rory]) {
    expect((await ana.post(`${anaTeam}/players`, { playerId: id })).status).toBe(201);
  }
  for (const id of [nba.kit, nba.lee]) {
    expect((await ben.post(`${benTeam}/players`, { playerId: id })).status).toBe(201);
  }
  return { ana, ben, league, base, anaTeam, benTeam };
}

const lineupOf = async (user: Browser, team: string, week?: string) =>
  (await (await user.get(`${team}/lineup${week ? `?week=${week}` : ""}`)).json()) as TeamLineup;
const lock = (user: Browser, team: string, playerId: number, gameId: number, slot: string) =>
  user.post(`${team}/lineup/locks`, { playerId, gameId, slot });
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;
const candidate = (lineup: TeamLineup, playerId: number) => {
  const found = lineup.candidates.find((c) => c.player.id === playerId);
  if (!found) throw new Error(`player ${playerId} is not a candidate`);
  return found;
};
const filled = (lineup: TeamLineup) =>
  lineup.slots.flatMap(({ slot, lock: l }) =>
    l ? [`${slot}:${l.player.name.split(" ")[0]}`] : [],
  );

/** Monday's game: Sam 30 points, Gil 12, Devon sat, Rory 20 and 10 rebounds, Kit 8, Lee 25. */
const playMonday = () =>
  finish(game.monday, {
    [nba.sam]: { points: 30 },
    [nba.gil]: { points: 12 },
    [nba.devon]: null,
    [nba.rory]: { points: 20, rebounds: 10 },
    [nba.kit]: { points: 8 },
    [nba.lee]: { points: 25 },
  });
const TUESDAY_MORNING = "2026-12-01T14:00:00Z";

describe("a lineup before any game", () => {
  it("has the league's slots, all empty, and everyone waiting for a game", async () => {
    const { ana, anaTeam, league } = await leagueOfTwo();
    expect(league.lineupSlots).toEqual({ G: 2, F: 2, C: 1, UTIL: 2 });

    // On Sunday the week before is still the current one.
    expect((await lineupOf(ana, anaTeam)).week).toMatchObject({
      start: WEEK_BEFORE,
      previous: null,
      next: null,
    });

    at("2026-11-30T18:00:00Z");
    const lineup = await lineupOf(ana, anaTeam);
    expect(lineup.team.name).toBe("Bricklayers");
    expect(lineup.canEdit).toBe(true);
    expect(lineup.week).toEqual({
      start: WEEK,
      end: "2026-12-06",
      closesAt: "2026-12-07T17:00:00.000Z",
      closed: false,
      previous: WEEK_BEFORE,
      next: null,
    });
    expect(lineup.slots.map((s) => s.slot)).toEqual(["G", "G", "F", "F", "C", "UTIL", "UTIL"]);
    expect(lineup.slots.every((s) => s.lock === null)).toBe(true);
    expect(lineup.total).toBe(0);
    expect(lineup.candidates.map((c) => c.state)).toEqual(Array(4).fill("waiting"));
    expect(candidate(lineup, nba.sam).nextGame).toEqual({
      id: game.monday,
      day: WEEK,
      startsAt: "2026-12-01T00:00:00.000Z",
      opponent: "DET",
      home: true,
    });
    expect(candidate(lineup, nba.rory).nextGame).toMatchObject({ opponent: "BOS", home: false });
  });
});

describe("what can be locked", () => {
  it("is a player's latest game, once it is over, until his next one tips off", async () => {
    const { ana, ben, anaTeam, benTeam } = await leagueOfTwo();

    // During the game nothing can be locked.
    at("2026-12-01T01:00:00Z");
    expect(candidate(await lineupOf(ana, anaTeam), nba.sam)).toMatchObject({
      state: "live",
      game: null,
      openSlots: [],
    });

    await playMonday();
    at(TUESDAY_MORNING);
    const mine = await lineupOf(ana, anaTeam);
    // Best game first; the player who sat comes last.
    expect(mine.candidates.map((c) => [c.player.name, c.state])).toEqual([
      ["Rory Mock", "lockable"],
      ["Sam Fixture", "lockable"],
      ["Gil Standin", "lockable"],
      ["Devon Sample", "sat"],
    ]);
    expect(candidate(mine, nba.sam)).toMatchObject({
      game: { id: game.monday, opponent: "DET", home: true, fantasyPoints: 30 },
      // Boston plays again on Wednesday.
      lockUntil: "2026-12-03T00:00:00.000Z",
      openSlots: ["G", "UTIL"],
    });
    expect(candidate(mine, nba.rory)).toMatchObject({
      game: { fantasyPoints: 32, home: false },
      // Detroit does not play again until Saturday.
      lockUntil: "2026-12-06T00:00:00.000Z",
      openSlots: ["C", "UTIL"],
    });
    expect(candidate(mine, nba.devon)).toMatchObject({ game: null, lockUntil: null });

    // On Thursday Boston has played again, so Monday's game is gone for its
    // players, while Detroit's can still lock theirs.
    at("2026-12-03T14:00:00Z");
    expect(candidate(await lineupOf(ana, anaTeam), nba.sam).state).toBe("live");
    await finish(game.wednesday, { [nba.sam]: { points: 4 }, [nba.gil]: null });
    const later = await lineupOf(ana, anaTeam);
    expect(candidate(later, nba.sam).game).toMatchObject({ id: game.wednesday, fantasyPoints: 4 });
    expect(candidate(later, nba.gil).state).toBe("sat");
    expect(candidate(later, nba.rory).game?.id).toBe(game.monday);
    expect(candidate(await lineupOf(ben, benTeam), nba.lee).game?.fantasyPoints).toBe(25);
  });

  it("says what a game in progress is heading for, for a player who is on the floor", async () => {
    const { ana, anaTeam } = await leagueOfTwo();
    // The week before, Sam scored 30.
    const [earlier] = await db
      .insert(games)
      .values({
        season: 2027,
        stage: "regular",
        gameDay: "2026-11-25",
        startsAt: new Date("2026-11-26T00:00:00Z"),
        status: "scheduled",
        homeTeamId: bos,
        awayTeamId: det,
      })
      .returning({ id: games.id });
    if (!earlier) throw new Error("game missing");
    await finish(earlier.id, { [nba.sam]: { points: 30 } });

    // The half on Monday: Sam has 20, Gil has not come on, and nothing is known of Devon.
    await db
      .update(games)
      .set({ status: "live", period: 3, clock: "12:00", homeScore: 58, awayScore: 51 })
      .where(eq(games.id, game.monday));
    await db.insert(playerGameStats).values(
      [
        { playerId: nba.sam, stats: { points: 20 } satisfies StatLine },
        { playerId: nba.gil, stats: null },
      ].map(({ playerId, stats }) => ({
        gameId: game.monday,
        playerId,
        teamId: bos,
        starter: stats !== null,
        didNotPlay: stats === null,
        minutes: stats === null ? 0 : 18,
        stats: stats ?? {},
        isFinal: false,
        sourceProvider: "test",
      })),
    );
    at("2026-12-01T01:15:00Z");
    const lineup = await lineupOf(ana, anaTeam);
    // Half a game left, on a usual night of 30: 15 more.
    expect(candidate(lineup, nba.sam)).toMatchObject({
      state: "live",
      game: null,
      openSlots: [],
      inPlay: {
        game: { id: game.monday, opponent: "DET", home: true },
        period: 3,
        clock: "12:00",
        score: { own: 58, opponent: 51 },
        counts: true,
      },
      live: {
        game: { id: game.monday, opponent: "DET", home: true },
        minutes: 18,
        stats: { points: 20 },
        fantasyPoints: 20,
        projected: 35,
      },
    });
    // The game is on for those who have not been in it too, with nothing of their own to show.
    const onNow = { period: 3, clock: "12:00", score: { own: 58, opponent: 51 }, counts: true };
    expect(candidate(lineup, nba.gil)).toMatchObject({ state: "live", live: null, inPlay: onNow });
    expect(candidate(lineup, nba.devon)).toMatchObject({
      state: "live",
      live: null,
      inPlay: onNow,
    });
    expect(lineup.candidates[0]?.player.id).toBe(nba.sam);

    // With three minutes left there is a sixteenth of a usual night to add.
    await db.update(games).set({ period: 4, clock: "3:00" }).where(eq(games.id, game.monday));
    expect(candidate(await lineupOf(ana, anaTeam), nba.sam).live).toMatchObject({
      fantasyPoints: 20,
      projected: 21.9,
    });

    // Once it is over it is a game to lock like any other.
    await db.delete(playerGameStats).where(eq(playerGameStats.gameId, game.monday));
    await finish(game.monday, { [nba.sam]: { points: 24 } });
    expect(candidate(await lineupOf(ana, anaTeam), nba.sam)).toMatchObject({
      state: "lockable",
      game: { fantasyPoints: 24 },
      live: null,
    });
  });

  it("is only a game the player was on the team for", async () => {
    const { ana, ben, anaTeam, benTeam } = await leagueOfTwo();
    // Ben drops Lee before Monday's game and Ana picks him up after it.
    await ben.delete(`${benTeam}/players/${nba.lee}`);
    await playMonday();
    at(TUESDAY_MORNING);
    await ana.post(`${anaTeam}/players`, { playerId: nba.lee });

    const lineup = await lineupOf(ana, anaTeam);
    expect(candidate(lineup, nba.lee)).toMatchObject({ state: "waiting", game: null });
    const refused = await lock(ana, anaTeam, nba.lee, game.monday, "F");
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe(
      "Lee Benchwarmer has no game that can be locked right now.",
    );
  });

  it("lasts until the week closes when the player has no game left in it", async () => {
    const { ana, anaTeam } = await leagueOfTwo();
    await playMonday();
    await finish(game.wednesday, {});
    await finish(game.saturday, { [nba.rory]: { points: 7 }, [nba.sam]: { points: 21 } });

    // Monday morning, before noon Eastern: Saturday's games can still be locked.
    at("2026-12-07T15:00:00Z");
    const lineup = await lineupOf(ana, anaTeam);
    expect(lineup.week).toMatchObject({ start: WEEK, closed: false });
    expect(candidate(lineup, nba.rory)).toMatchObject({
      game: { id: game.saturday, fantasyPoints: 7 },
      lockUntil: "2026-12-07T17:00:00.000Z",
    });
    expect((await lock(ana, anaTeam, nba.sam, game.saturday, "G")).status).toBe(201);
  });
});

describe("locking a game", () => {
  it("puts the player in the slot, for good", async () => {
    const { ana, anaTeam } = await leagueOfTwo();
    await playMonday();
    at(TUESDAY_MORNING);

    const locked = await lock(ana, anaTeam, nba.rory, game.monday, "UTIL");
    expect(locked.status).toBe(201);
    const lineup = (await locked.json()) as TeamLineup;
    expect(filled(lineup)).toEqual(["UTIL:Rory"]);
    expect(lineup.slots.find((s) => s.lock)?.lock).toEqual({
      player: { id: nba.rory, name: "Rory Mock", positions: ["C"], nbaTeam: "DET" },
      game: {
        id: game.monday,
        day: WEEK,
        startsAt: "2026-12-01T00:00:00.000Z",
        opponent: "BOS",
        home: false,
      },
      fantasyPoints: 32,
      auto: false,
    });
    expect(lineup.total).toBe(32);
    expect(lineup.candidates.map((c) => c.player.name)).not.toContain("Rory Mock");

    const again = await lock(ana, anaTeam, nba.rory, game.monday, "C");
    expect(again.status).toBe(409);
    expect((await errorOf(again)).message).toBe("Rory Mock is already in this week's lineup.");

    // Dropping him afterwards does not take the game back.
    expect((await ana.delete(`${anaTeam}/players/${nba.rory}`)).status).toBe(200);
    const after = await lineupOf(ana, anaTeam);
    expect(filled(after)).toEqual(["UTIL:Rory"]);
    expect(after.total).toBe(32);
  });

  it("adds up the week with the league's scoring rules, bonuses included", async () => {
    const { ana, anaTeam } = await leagueOfTwo({
      scoringRules: {
        weights: { points: 1, rebounds: 1.2 },
        bonuses: [
          {
            name: "Double-double",
            points: 2.5,
            required: 2,
            conditions: [
              { stat: "points", atLeast: 10 },
              { stat: "rebounds", atLeast: 10 },
            ],
          },
        ],
      },
    });
    await playMonday();
    at(TUESDAY_MORNING);
    await lock(ana, anaTeam, nba.rory, game.monday, "C");
    const lineup = (await (
      await lock(ana, anaTeam, nba.sam, game.monday, "G")
    ).json()) as TeamLineup;
    // Rory: 20 + 12 + 2.5. Sam: 30.
    expect(lineup.total).toBe(64.5);
  });

  it("needs a slot the player fits that is still empty", async () => {
    const { ana, anaTeam } = await leagueOfTwo({ lineupSlots: { G: 1, F: 1, C: 1, UTIL: 1 } });
    await playMonday();
    at(TUESDAY_MORNING);

    const wrong = await lock(ana, anaTeam, nba.sam, game.monday, "F");
    expect(wrong.status).toBe(409);
    expect((await errorOf(wrong)).message).toBe("Sam Fixture does not fit a forward slot.");

    expect((await lock(ana, anaTeam, nba.sam, game.monday, "G")).status).toBe(201);
    const full = await lock(ana, anaTeam, nba.gil, game.monday, "G");
    expect(full.status).toBe(409);
    expect((await errorOf(full)).message).toBe("This week's guard slots are all taken.");
    expect(candidate(await lineupOf(ana, anaTeam), nba.gil).openSlots).toEqual(["UTIL"]);

    expect((await lock(ana, anaTeam, nba.gil, game.monday, "UTIL")).status).toBe(201);
    expect(filled(await lineupOf(ana, anaTeam))).toEqual(["G:Sam", "UTIL:Gil"]);
  });

  it("lets a player listed at two positions take a slot of either", async () => {
    await db.update(players).set({ position: "F-C" }).where(sql`${players.id} = ${nba.rory}`);
    const { ana, anaTeam } = await leagueOfTwo({ lineupSlots: { G: 1, F: 1, C: 1, UTIL: 1 } });
    await playMonday();
    at(TUESDAY_MORNING);

    const rory = candidate(await lineupOf(ana, anaTeam), nba.rory);
    expect(rory.player.positions).toEqual(["F", "C"]);
    expect(rory.openSlots).toEqual(["F", "C", "UTIL"]);
    const wrong = await lock(ana, anaTeam, nba.rory, game.monday, "G");
    expect(wrong.status).toBe(409);
    expect((await errorOf(wrong)).message).toBe("Rory Mock does not fit a guard slot.");

    expect((await lock(ana, anaTeam, nba.rory, game.monday, "F")).status).toBe(201);
    expect(filled(await lineupOf(ana, anaTeam))).toEqual(["F:Rory"]);
  });

  it("goes by the positions the commissioner gave a player", async () => {
    const { ana, ben, base, anaTeam } = await leagueOfTwo({
      lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
    });
    await playMonday();
    at(TUESDAY_MORNING);
    // Sam is a guard to the data source. Here he is a center.
    expect(candidate(await lineupOf(ana, anaTeam), nba.sam).openSlots).toEqual(["G"]);
    const refused = await ben.put(`${base}/players/${nba.sam}/positions`, { positions: ["C"] });
    expect(refused.status).toBe(403);
    const set = await ana.put(`${base}/players/${nba.sam}/positions`, { positions: ["C"] });
    expect(set.status).toBe(200);

    const sam = candidate(await lineupOf(ana, anaTeam), nba.sam);
    expect(sam.player.positions).toEqual(["C"]);
    expect(sam.openSlots).toEqual(["C"]);
    expect((await lock(ana, anaTeam, nba.sam, game.monday, "G")).status).toBe(409);
    expect((await lock(ana, anaTeam, nba.sam, game.monday, "C")).status).toBe(201);

    // A game that is locked stays where it is, whatever he is called later.
    await ana.put(`${base}/players/${nba.sam}/positions`, { positions: null });
    const lineup = await lineupOf(ana, anaTeam);
    expect(filled(lineup)).toEqual(["C:Sam"]);
    expect(lineup.slots.find((s) => s.lock)?.lock?.player.positions).toEqual(["G"]);
  });

  it("fills a week at its close by the positions the commissioner gave", async () => {
    const { ana, base, anaTeam } = await leagueOfTwo({
      lineupSlots: { G: 1, F: 0, C: 1, UTIL: 0 },
    });
    // Gil is a guard to the data source, and Ana's league calls him a center.
    await ana.put(`${base}/players/${nba.gil}/positions`, { positions: ["C"] });
    await finish(game.monday, {});
    await finish(game.wednesday, {});
    await finish(game.saturday, { [nba.sam]: { points: 30 }, [nba.gil]: { points: 12 } });
    at("2026-12-07T17:00:00Z");

    // As guards, only the better of the two would have counted.
    expect(filled(await lineupOf(ana, anaTeam, WEEK))).toEqual(["G:Sam", "C:Gil"]);
  });

  it("refuses a game that is not the player's latest, is not over, or was sat out", async () => {
    const { ana, anaTeam } = await leagueOfTwo();
    at("2026-12-01T01:00:00Z");
    const early = await lock(ana, anaTeam, nba.sam, game.monday, "G");
    expect(early.status).toBe(409);
    expect((await errorOf(early)).message).toBe(
      "Sam Fixture is playing right now. Lock the game once it is over.",
    );

    await playMonday();
    at(TUESDAY_MORNING);
    expect((await lock(ana, anaTeam, nba.devon, game.monday, "F")).status).toBe(409);

    // Boston plays again; the page still showing Monday's game is out of date.
    await finish(game.wednesday, { [nba.sam]: { points: 4 } });
    at("2026-12-03T14:00:00Z");
    const stale = await lock(ana, anaTeam, nba.sam, game.monday, "G");
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).message).toBe(
      "Sam Fixture has played again since. Look at his latest game before locking it.",
    );
    expect(filled(await lineupOf(ana, anaTeam))).toEqual([]);
  });

  it("is for the team's owner and the commissioner", async () => {
    const { ana, ben, anaTeam, benTeam, base } = await leagueOfTwo();
    await playMonday();
    at(TUESDAY_MORNING);

    expect((await lineupOf(ben, anaTeam)).canEdit).toBe(false);
    expect((await lock(ben, anaTeam, nba.sam, game.monday, "G")).status).toBe(403);
    // Ben cannot lock a player who is not his either.
    expect((await lock(ben, benTeam, nba.sam, game.monday, "G")).status).toBe(404);
    expect((await lock(ben, benTeam, 9999, game.monday, "G")).status).toBe(404);

    // The commissioner can lock for Ben's team.
    expect((await lineupOf(ana, benTeam)).canEdit).toBe(true);
    expect((await lock(ana, benTeam, nba.lee, game.monday, "F")).status).toBe(201);
    expect(filled(await lineupOf(ben, benTeam))).toEqual(["F:Lee"]);

    const cara = await signedUp("Cara");
    expect((await cara.get(`${anaTeam}/lineup`)).status).toBe(404);
    expect((await lock(cara, anaTeam, nba.sam, game.monday, "G")).status).toBe(404);
    expect((await cara.get(`${base}/scores`)).status).toBe(404);
    expect((await testBrowser(app).get(`${anaTeam}/lineup`)).status).toBe(401);
    expect((await ana.get(`${base}/teams/999/lineup`)).status).toBe(404);

    const elsewhere = await ana.postFrom("https://evil.example", `${anaTeam}/lineup/locks`, {
      playerId: nba.sam,
      gameId: game.monday,
      slot: "G",
    });
    expect(elsewhere.status).toBe(403);
    expect((await ana.get(`${anaTeam}/lineup?week=2026-12-01`)).status).toBe(400);
    expect((await ana.post(`${anaTeam}/lineup/locks`, { playerId: nba.sam })).status).toBe(400);
  });
});

describe("the league's scores", () => {
  it("list every team's week, best first", async () => {
    const { ana, ben, anaTeam, benTeam, base } = await leagueOfTwo();
    await playMonday();
    at(TUESDAY_MORNING);
    await lock(ana, anaTeam, nba.gil, game.monday, "G");
    await lock(ben, benTeam, nba.lee, game.monday, "UTIL");

    const scores = (await (await ben.get(`${base}/scores`)).json()) as LeagueScores;
    expect(scores.week).toMatchObject({ start: WEEK, closed: false });
    expect(scores.teams).toEqual([
      { id: 2, name: "Airballs", owner: expect.any(Object), total: 25, locked: 1, slots: 7 },
      { id: 1, name: "Bricklayers", owner: expect.any(Object), total: 12, locked: 1, slots: 7 },
    ]);
  });
});

describe("when the week closes", () => {
  /** Monday and Saturday are played; Ana locks Gil's Monday game herself. */
  async function playedWeek(extra: object = {}) {
    const league = await leagueOfTwo(extra);
    await playMonday();
    at(TUESDAY_MORNING);
    expect((await lock(league.ana, league.anaTeam, nba.gil, game.monday, "G")).status).toBe(201);
    await finish(game.wednesday, { [nba.sam]: { points: 40 }, [nba.devon]: { points: 18 } });
    await finish(game.saturday, {
      [nba.sam]: { points: 22 },
      [nba.gil]: { points: 50 },
      [nba.devon]: null,
      [nba.rory]: { points: 9 },
      [nba.kit]: { points: 15 },
      [nba.lee]: { points: 3 },
    });
    return league;
  }
  const AFTER_CLOSE = "2026-12-07T17:00:00Z";

  it("fills empty slots with the last games of players nobody locked", async () => {
    const { ana, ben, anaTeam, benTeam, base } = await playedWeek();
    at(AFTER_CLOSE);

    const mine = await lineupOf(ana, anaTeam, WEEK);
    expect(mine.week).toMatchObject({ closed: true, next: "2026-12-07" });
    expect(mine.candidates).toEqual([]);
    // Gil stays where Ana put him, with Monday's 12 and not Saturday's 50.
    // Sam gets Saturday's 22, his last game, not Wednesday's 40. Devon sat on
    // Saturday, so he fills nothing.
    expect(filled(mine)).toEqual(["G:Gil", "G:Sam", "C:Rory"]);
    expect(mine.slots.filter((s) => s.lock).map((s) => s.lock?.auto)).toEqual([false, true, true]);
    expect(mine.total).toBe(12 + 22 + 9);
    expect(filled(await lineupOf(ben, benTeam, WEEK))).toEqual(["G:Kit", "F:Lee"]);

    // Reading again changes nothing, and the week is marked closed once.
    expect(filled(await lineupOf(ana, anaTeam, WEEK))).toEqual(["G:Gil", "G:Sam", "C:Rory"]);
    expect((await db.select().from(leagueWeeks)).map((row) => row.week).sort()).toEqual([
      WEEK_BEFORE,
      WEEK,
    ]);
    expect(await db.select().from(lineupLocks)).toHaveLength(5);

    const scores = (await (await ana.get(`${base}/scores?week=${WEEK}`)).json()) as LeagueScores;
    expect(scores.teams.map((team) => [team.name, team.total, team.locked])).toEqual([
      ["Bricklayers", 43, 3],
      ["Airballs", 18, 2],
    ]);
  });

  it("starts a new week, in which last week's games cannot be locked", async () => {
    const { ana, anaTeam } = await playedWeek();
    at(AFTER_CLOSE);

    const current = await lineupOf(ana, anaTeam);
    expect(current.week).toMatchObject({ start: "2026-12-07", previous: WEEK, next: null });
    expect(filled(current)).toEqual([]);
    expect(candidate(current, nba.sam)).toMatchObject({
      state: "waiting",
      nextGame: { id: game.nextTuesday },
    });
    const late = await lock(ana, anaTeam, nba.devon, game.saturday, "F");
    expect(late.status).toBe(409);
  });

  it("uses the players each team had at the close, whenever anyone next looks", async () => {
    const { ana, ben, anaTeam, benTeam } = await playedWeek();
    // Nobody opens the app until Tuesday, and the first thing that happens is
    // a trade of sorts: Ana drops Sam and Ben picks him up.
    at("2026-12-08T15:00:00Z");
    expect((await ana.delete(`${anaTeam}/players/${nba.sam}`)).status).toBe(200);
    expect((await ben.post(`${benTeam}/players`, { playerId: nba.sam })).status).toBe(201);

    expect(filled(await lineupOf(ana, anaTeam, WEEK))).toEqual(["G:Gil", "G:Sam", "C:Rory"]);
    expect(filled(await lineupOf(ben, benTeam, WEEK))).toEqual(["G:Kit", "F:Lee"]);
  });

  it("puts the best games in when there are more than fit", async () => {
    // One guard slot and one utility slot for three guards and a forward.
    const { ana, ben, anaTeam, benTeam } = await leagueOfTwo({
      lineupSlots: { G: 1, F: 0, C: 0, UTIL: 1 },
    });
    await ben.delete(`${benTeam}/players/${nba.kit}`);
    await ana.post(`${anaTeam}/players`, { playerId: nba.kit });
    await finish(game.monday, {
      [nba.sam]: { points: 10 },
      [nba.gil]: { points: 30 },
      [nba.devon]: { points: 20 },
      [nba.kit]: { points: 25 },
      [nba.rory]: { points: 5 },
    });
    at("2026-12-07T17:00:00Z");
    expect(filled(await lineupOf(ana, anaTeam, WEEK))).toEqual(["G:Gil", "UTIL:Kit"]);
  });

  it("closes every week nobody looked at", async () => {
    const { ana, anaTeam } = await playedWeek();
    await finish(game.nextTuesday, { [nba.sam]: { points: 11 } });
    at("2026-12-21T18:00:00Z");

    expect((await lineupOf(ana, anaTeam)).week.start).toBe("2026-12-21");
    expect((await db.select().from(leagueWeeks)).map((row) => row.week).sort()).toEqual([
      WEEK_BEFORE,
      WEEK,
      "2026-12-07",
      "2026-12-14",
    ]);
    expect(filled(await lineupOf(ana, anaTeam, "2026-12-07"))).toEqual(["G:Sam"]);
    expect(filled(await lineupOf(ana, anaTeam, "2026-12-14"))).toEqual([]);
  });
});

describe("lineup slots in the league's settings", () => {
  it("can be set when a league is made and changed later", async () => {
    const { ana, league, base, anaTeam } = await leagueOfTwo({
      lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
    });
    expect(league.lineupSlots).toEqual({ G: 1, F: 1, C: 1, UTIL: 0 });

    const changed = await ana.patch(base, { lineupSlots: { G: 3, F: 0, C: 0, UTIL: 1 } });
    expect(changed.status).toBe(200);
    expect(((await changed.json()) as League).lineupSlots).toEqual({ G: 3, F: 0, C: 0, UTIL: 1 });
    expect((await lineupOf(ana, anaTeam)).slots.map((s) => s.slot)).toEqual([
      "G",
      "G",
      "G",
      "UTIL",
    ]);
  });

  it("must fit in the roster and cannot be empty", async () => {
    const ana = await signedUp("Ana");
    const tooBig = await ana.post("/api/v1/leagues", {
      name: "League",
      teamName: "Team",
      rosterSize: 5,
      lineupSlots: { G: 2, F: 2, C: 1, UTIL: 1 },
    });
    expect(tooBig.status).toBe(409);
    expect((await errorOf(tooBig)).message).toBe(
      "A lineup of 6 does not fit a roster of 5. Make the lineup smaller or the roster larger.",
    );
    const none = await ana.post("/api/v1/leagues", {
      name: "League",
      teamName: "Team",
      lineupSlots: { G: 0, F: 0, C: 0, UTIL: 0 },
    });
    expect(none.status).toBe(409);
    const invalid = await ana.post("/api/v1/leagues", {
      name: "League",
      teamName: "Team",
      lineupSlots: { G: 11, F: 0, C: 0, UTIL: 0 },
    });
    expect(invalid.status).toBe(400);

    const { ana: commissioner, base } = await (async () => {
      await db.execute(sql`truncate users, leagues restart identity cascade`);
      return leagueOfTwo();
    })();
    // The default lineup of 7 no longer fits a roster cut to 6.
    expect((await commissioner.patch(base, { rosterSize: 6 })).status).toBe(409);
    expect(
      (
        await commissioner.patch(base, {
          rosterSize: 6,
          lineupSlots: { G: 2, F: 2, C: 1, UTIL: 1 },
        })
      ).status,
    ).toBe(200);
  });

  it("cannot lose a slot that holds a locked game this week", async () => {
    const { ana, ben, base, benTeam } = await leagueOfTwo();
    await playMonday();
    at(TUESDAY_MORNING);
    await lock(ben, benTeam, nba.kit, game.monday, "UTIL");

    const refused = await ana.patch(base, { lineupSlots: { G: 2, F: 2, C: 1, UTIL: 0 } });
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe(
      "Airballs has already locked 1 utility slot this week. Change it after the week closes.",
    );
    expect((await ana.patch(base, { lineupSlots: { G: 2, F: 2, C: 1, UTIL: 1 } })).status).toBe(
      200,
    );
  });
});
