import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "../db/client.ts";
import { games, playerGameStats, players, seasonSchedules, statCorrections } from "../db/schema.ts";
import { loadEnv } from "../env.ts";
import { MIGRATIONS_DIR } from "../paths.ts";
import { ProviderError, type ProviderPlayerLine, type StatsProvider } from "../providers/types.ts";
import { syncBoxScore, syncGames, syncRosters, syncTeams } from "./sync.ts";
import {
  createCatchUp,
  createLivePoll,
  leagueDay,
  sweepCorrections,
  syncReference,
  syncSchedule,
} from "./tasks.ts";
import { fakeProvider, game, line } from "./testing.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  await db.execute(sql`truncate teams, players, games, season_schedules restart identity cascade`);
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Tip-off of the test game: 7pm Eastern on December 4. */
const TIP_OFF = new Date("2026-12-05T00:00:00.000Z");
const sinceTip = (ms: number) => new Date(TIP_OFF.getTime() + ms);

/** Teams and rosters are synced and game "g-1" is stored with the given status. */
async function setUp(provider: StatsProvider, state: ReturnType<typeof fakeProvider>["state"]) {
  await syncTeams(db, provider);
  await syncRosters(db, provider);
  await syncGames(db, provider, "2026-12-04");
  state.calls.length = 0;
  const [row] = await db.select({ id: games.id }).from(games);
  if (!row) throw new Error("no game was stored");
  return row.id;
}

const storedGame = async (id: number) => {
  const [row] = await db.select().from(games).where(eq(games.id, id));
  if (!row) throw new Error(`no game ${id}`);
  return row;
};

describe("leagueDay", () => {
  it("counts a late West Coast game as the same day, in US Eastern time", () => {
    // 10:30pm Eastern on the 4th.
    expect(leagueDay(new Date("2026-12-05T03:30:00Z"))).toBe("2026-12-04");
    // 12:30am Eastern on the 5th.
    expect(leagueDay(new Date("2026-12-05T05:30:00Z"))).toBe("2026-12-05");
  });
});

describe("syncReference", () => {
  it("syncs teams and players, and gives the players on our list their corrected position", async () => {
    const { provider } = fakeProvider();
    const result = await syncReference(db, provider, { "Devon Sample": "F-C" });

    expect(result.teams.created).toBe(2);
    expect(result.players.created).toBe(3);
    const rows = await db
      .select({ name: players.fullName, corrected: players.correctedPosition })
      .from(players)
      .orderBy(players.fullName);
    expect(rows).toEqual([
      { name: "Devon Sample", corrected: "F-C" },
      { name: "Rory Example", corrected: null },
      { name: "Sam Fixture", corrected: null },
    ]);
  });
});

describe("syncSchedule", () => {
  it("syncs teams first on an empty database, then yesterday through two weeks ahead", async () => {
    const { provider, state } = fakeProvider();
    state.games = [];
    state.gamesByDay["2026-12-04"] = [game("g-1", "final")];
    state.gamesByDay["2026-12-06"] = [game("g-2", "scheduled", "2026-12-07T00:00:00.000Z")];

    // Noon Eastern on December 5.
    const result = await syncSchedule(db, provider, new Date("2026-12-05T17:00:00Z"));

    expect(result).toEqual({ days: 16, games: 2, created: 2, updated: 0, skipped: 0 });
    expect(state.calls[0]).toBe("teams");
    expect(state.calls).toHaveLength(17);
    expect(state.calls[1]).toBe("games:2026-12-04");
    expect(state.calls.at(-1)).toBe("games:2026-12-19");

    state.calls.length = 0;
    await syncSchedule(db, provider, new Date("2026-12-05T17:00:00Z"));
    expect(state.calls).not.toContain("teams");
  });
});

describe("live poll", () => {
  it("makes no requests when no game is near", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "scheduled")];
    await setUp(provider, state);
    const poll = createLivePoll(db, provider);

    expect(await poll(sinceTip(-3 * HOUR))).toMatchObject({ games: 0, boxScores: 0 });
    expect(state.calls).toEqual([]);
  });

  it("follows a game from just before tip-off to final, then goes quiet", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "scheduled")];
    const gameId = await setUp(provider, state);
    const poll = createLivePoll(db, provider);
    const sam = () => state.box.players[0] as ProviderPlayerLine;

    // Three minutes before tip-off: checks the scoreboard, but there is no box score to fetch.
    expect(await poll(sinceTip(-3 * MINUTE))).toMatchObject({ games: 1, boxScores: 0 });
    expect(state.calls).toEqual(["games:2026-12-04"]);

    // Tip-off. Lines are stored, not yet final.
    state.games = [game("g-1", "live")];
    state.box.status = "live";
    sam().stats = { points: 2 };
    expect(await poll(sinceTip(2 * MINUTE))).toMatchObject({ games: 1, boxScores: 1, changed: 2 });
    expect(await storedGame(gameId)).toMatchObject({ status: "live", period: 3, clock: "7:42" });

    // Mid-game: the line moves and is simply overwritten.
    sam().stats = { points: 14, rebounds: 3 };
    expect(await poll(sinceTip(HOUR))).toMatchObject({ boxScores: 1, changed: 1, corrections: 0 });

    // Final.
    state.games = [game("g-1", "final")];
    state.box.status = "final";
    sam().stats = { points: 20, rebounds: 5 };
    expect(await poll(sinceTip(150 * MINUTE))).toMatchObject({ boxScores: 1, changed: 1 });
    expect(await storedGame(gameId)).toMatchObject({ status: "final", homeScore: 107 });
    const lines = await db.select().from(playerGameStats);
    expect(lines).toHaveLength(2);
    expect(lines.every((row) => row.isFinal)).toBe(true);
    expect(await db.select().from(statCorrections)).toHaveLength(0);

    // Nothing left to do for this game.
    state.calls.length = 0;
    expect(await poll(sinceTip(151 * MINUTE))).toMatchObject({ games: 0 });
    expect(state.calls).toEqual([]);
  });

  it("goes quiet after the final even if a line was dropped from the box score on the way", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "live")];
    state.box.status = "live";
    const gameId = await setUp(provider, state);
    const poll = createLivePoll(db, provider);

    // The live box score lists a player who is not playing; the final one does not.
    state.box.players.push({
      ...line("p-dev", "Devon Sample", "t-bos", {}),
      starter: false,
      didNotPlay: true,
      minutes: null,
    });
    expect(await poll(sinceTip(2 * MINUTE))).toMatchObject({ boxScores: 1, changed: 3 });
    state.games = [game("g-1", "final")];
    state.box.status = "final";
    state.box.players.pop();
    expect(await poll(sinceTip(150 * MINUTE))).toMatchObject({ games: 1, boxScores: 1 });
    expect(await storedGame(gameId)).toMatchObject({ status: "final" });

    // His line does not keep the game on the list of ones to fetch.
    state.calls.length = 0;
    expect(await poll(sinceTip(151 * MINUTE))).toMatchObject({ games: 0 });
    expect(state.calls).toEqual([]);
  });

  it("captures the final box score later if fetching it fails when the game ends", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "live")];
    state.box.status = "live";
    const gameId = await setUp(provider, state);
    const poll = createLivePoll(db, provider);
    await poll(sinceTip(HOUR));

    // The game ends, but the box score request fails.
    state.games = [game("g-1", "final")];
    state.box.status = "final";
    (state.box.players[0] as ProviderPlayerLine).stats = { points: 22, rebounds: 5 };
    state.failing.set("box:g-1", new ProviderError("unavailable", "HTTP 503"));
    const failed = await poll(sinceTip(150 * MINUTE));
    expect(failed.failures).toHaveLength(1);
    expect(failed.failures[0]?.gameId).toBe(gameId);
    expect((await storedGame(gameId)).status).toBe("final");
    expect((await db.select().from(playerGameStats)).some((row) => row.isFinal)).toBe(false);

    // Thirty seconds later it is still within the retry delay: no request.
    state.failing.clear();
    state.calls.length = 0;
    expect(await poll(sinceTip(150 * MINUTE + 30_000))).toMatchObject({ games: 1, boxScores: 0 });
    expect(state.calls).toEqual([]);

    // After the delay the final lines are captured.
    expect(await poll(sinceTip(152 * MINUTE))).toMatchObject({ boxScores: 1, changed: 1 });
    const lines = await db.select().from(playerGameStats);
    expect(lines.every((row) => row.isFinal)).toBe(true);
    // The game went straight from live numbers to final ones: not a correction.
    expect(await db.select().from(statCorrections)).toHaveLength(0);
  });

  it("keeps polling other games when one game's box score fails", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "live"), game("g-2", "live")];
    state.box.status = "live";
    await setUp(provider, state);
    state.failing.set("box:g-1", new ProviderError("invalid_response", "bad stat"));

    const result = await createLivePoll(db, provider)(sinceTip(HOUR));
    expect(result).toMatchObject({ games: 2, boxScores: 1 });
    expect(result.failures).toHaveLength(1);
    expect(await db.select().from(playerGameStats)).toHaveLength(2);
  });

  it("fails as a whole when the provider is blocking us", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "live"), game("g-2", "live")];
    await setUp(provider, state);
    state.failing.set("box:g-1", new ProviderError("blocked", "HTTP 403"));
    state.failing.set("box:g-2", new ProviderError("blocked", "HTTP 403"));

    await expect(createLivePoll(db, provider)(sinceTip(HOUR))).rejects.toMatchObject({
      kind: "blocked",
    });
  });

  it("stops waiting for a game that never started", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "scheduled")];
    await setUp(provider, state);

    expect(await createLivePoll(db, provider)(sinceTip(13 * HOUR))).toMatchObject({ games: 0 });
    expect(state.calls).toEqual([]);
  });
});

describe("sweepCorrections", () => {
  /** Game "g-1" is final and its box score was stored at `syncedAt`. */
  async function finalGameSyncedAt(syncedAt: Date) {
    const fake = fakeProvider();
    const gameId = await setUp(fake.provider, fake.state);
    await syncBoxScore(db, fake.provider, gameId, syncedAt);
    fake.state.calls.length = 0;
    return { ...fake, gameId };
  }

  it("rechecks a recent game after six hours and records what changed", async () => {
    const { provider, state } = await finalGameSyncedAt(sinceTip(3 * HOUR));
    (state.box.players[0] as ProviderPlayerLine).stats = { points: 20, rebounds: 4 };

    // Five hours on: not due yet.
    expect(await sweepCorrections(db, provider, sinceTip(8 * HOUR))).toMatchObject({ checked: 0 });
    expect(state.calls).toEqual([]);

    // Seven hours on: due, and the lost rebound is logged.
    expect(await sweepCorrections(db, provider, sinceTip(10 * HOUR))).toEqual({
      checked: 1,
      corrections: 1,
      failures: [],
    });
    expect(await db.select().from(statCorrections)).toHaveLength(1);

    // Having just checked, it is not due again.
    state.calls.length = 0;
    expect(await sweepCorrections(db, provider, sinceTip(11 * HOUR))).toMatchObject({ checked: 0 });
    expect(state.calls).toEqual([]);
  });

  it("rechecks an older game once a day", async () => {
    const { provider } = await finalGameSyncedAt(sinceTip(3 * DAY));

    expect(await sweepCorrections(db, provider, sinceTip(3 * DAY + 7 * HOUR))).toMatchObject({
      checked: 0,
    });
    expect(await sweepCorrections(db, provider, sinceTip(4 * DAY + HOUR))).toMatchObject({
      checked: 1,
    });
  });

  it("leaves a game alone once it is more than eight days old", async () => {
    const { provider, state } = await finalGameSyncedAt(sinceTip(3 * HOUR));

    expect(await sweepCorrections(db, provider, sinceTip(9 * DAY))).toMatchObject({ checked: 0 });
    expect(state.calls).toEqual([]);
  });

  it("does not touch a game that is still live", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "live")];
    state.box.status = "live";
    const gameId = await setUp(provider, state);
    await syncBoxScore(db, provider, gameId, sinceTip(HOUR));
    state.calls.length = 0;

    expect(await sweepCorrections(db, provider, sinceTip(12 * HOUR))).toMatchObject({ checked: 0 });
    expect(state.calls).toEqual([]);
  });

  it("reports a game it could not recheck and carries on", async () => {
    const { provider, state, gameId } = await finalGameSyncedAt(sinceTip(3 * HOUR));
    state.failing.set("box:g-1", new ProviderError("unavailable", "HTTP 503"));

    const result = await sweepCorrections(db, provider, sinceTip(10 * HOUR));
    expect(result).toMatchObject({ checked: 0, corrections: 0 });
    expect(result.failures.map((f) => f.gameId)).toEqual([gameId]);
  });
});

describe("box score sync", () => {
  it("records when the box score was fetched, even if nothing changed", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await setUp(provider, state);

    await syncBoxScore(db, provider, gameId, sinceTip(3 * HOUR));
    await syncBoxScore(db, provider, gameId, sinceTip(4 * HOUR));
    expect((await storedGame(gameId)).boxScoreSyncedAt).toEqual(sinceTip(4 * HOUR));
  });
});

describe("catch-up", () => {
  // Noon Eastern on October 6, in a season that began on October 1.
  const NOW = new Date("2026-10-06T16:00:00Z");
  const later = (ms: number) => new Date(NOW.getTime() + ms);

  /** A provider whose season is a week long, with no games unless a test adds them. */
  function shortSeason() {
    const fake = fakeProvider();
    fake.state.games = [];
    fake.state.season = { year: 2027, startDay: "2026-10-01", endDay: "2026-10-07" };
    return fake;
  }
  const gameCalls = (calls: string[]) => calls.filter((call) => call.startsWith("games:"));
  const boxCalls = (calls: string[]) => calls.filter((call) => call.startsWith("box:"));

  it("loads the season's schedule a few days at a time and remembers how far it got", async () => {
    const { provider, state } = shortSeason();
    const catchUp = createCatchUp(db, provider, { maxRequests: 4 });

    // The first run spends one request on learning the season.
    expect(await catchUp(NOW)).toMatchObject({ scheduleDays: 3, scheduleComplete: false });
    expect(state.calls).toEqual([
      "teams",
      "season",
      "games:2026-10-01",
      "games:2026-10-02",
      "games:2026-10-03",
    ]);
    expect(await db.select().from(seasonSchedules)).toEqual([
      { provider: "fake", season: 2027, loadedThrough: "2026-10-03" },
    ]);

    // A restart carries on from there instead of starting over.
    state.calls.length = 0;
    const afterRestart = createCatchUp(db, provider, { maxRequests: 4 });
    expect(await afterRestart(NOW)).toMatchObject({ scheduleDays: 3, scheduleComplete: false });
    expect(await afterRestart(NOW)).toMatchObject({ scheduleDays: 1, scheduleComplete: true });
    expect(gameCalls(state.calls)).toEqual([
      "games:2026-10-04",
      "games:2026-10-05",
      "games:2026-10-06",
      "games:2026-10-07",
    ]);
  });

  it("makes no requests once there is nothing left, apart from learning the season each day", async () => {
    const { provider, state } = shortSeason();
    const catchUp = createCatchUp(db, provider);
    await catchUp(NOW);
    state.calls.length = 0;

    expect(await catchUp(later(MINUTE))).toMatchObject({
      scheduleDays: 0,
      scheduleComplete: true,
      boxScores: 0,
      boxScoresLeft: 0,
    });
    expect(state.calls).toEqual([]);

    await catchUp(later(DAY));
    expect(state.calls).toEqual(["season"]);
  });

  it("then loads the seasons before it, latest first, and only their regular season box scores", async () => {
    const { provider, state } = shortSeason();
    state.earlierSeasons = [
      { year: 2026, startDay: "2026-05-01", endDay: "2026-05-04" },
      { year: 2025, startDay: "2025-11-30", endDay: "2025-12-03" },
      { year: 2024, startDay: "2025-07-01", endDay: "2025-07-04" },
    ];
    const old = (ref: string, day: string, season: number, stage = "regular") => ({
      ...game(ref, "final", `${day}T23:00:00.000Z`),
      season,
      stage: stage as "regular",
    });
    state.gamesByDay = {
      "2026-05-02": [old("g-last", "2026-05-02", 2026)],
      "2026-05-03": [old("g-playoff", "2026-05-03", 2026, "playoffs")],
      "2025-12-01": [old("g-before", "2025-12-01", 2025)],
    };
    const catchUp = createCatchUp(db, provider, { maxRequests: 9, pastSeasons: 2 });

    // This season comes first: learning it and its seven days use eight
    // requests, and the last one finds the season before.
    const first = await catchUp(NOW);
    expect(first).toMatchObject({
      scheduleDays: 7,
      scheduleComplete: true,
      earlier: [{ season: { year: 2026 }, scheduleDays: 0, scheduleComplete: false }],
    });
    expect(state.calls.at(-1)).toBe("season");

    state.calls.length = 0;
    const second = await catchUp(NOW);
    expect(second.earlier).toEqual([
      { season: state.earlierSeasons[0], scheduleDays: 4, scheduleComplete: true },
      { season: state.earlierSeasons[1], scheduleDays: 4, scheduleComplete: true },
    ]);
    expect(state.calls).toEqual([
      "games:2026-05-01",
      "games:2026-05-02",
      "games:2026-05-03",
      "games:2026-05-04",
      "season",
      "games:2025-11-30",
      "games:2025-12-01",
      "games:2025-12-02",
      "games:2025-12-03",
    ]);

    // The season before those two is never asked about, and a playoff game
    // of a season that is over is not worth a request.
    state.calls.length = 0;
    const third = await catchUp(NOW);
    expect(third).toMatchObject({ boxScores: 2, boxScoresLeft: 0 });
    expect(state.calls).toEqual(["box:g-last", "box:g-before"]);
    const stored = await db
      .select({ season: games.season, synced: games.boxScoreSyncedAt })
      .from(games)
      .orderBy(games.startsAt);
    expect(stored.map((row) => [row.season, row.synced !== null])).toEqual([
      [2025, true],
      [2026, true],
      [2026, false],
    ]);

    state.calls.length = 0;
    await catchUp(later(MINUTE));
    expect(state.calls).toEqual([]);
  });

  it("stops looking back when the provider has no earlier season", async () => {
    const { provider, state } = shortSeason();
    const catchUp = createCatchUp(db, provider, { pastSeasons: 2 });
    expect(await catchUp(NOW)).toMatchObject({ scheduleComplete: true, earlier: [] });
    expect(state.calls.filter((call) => call === "season")).toHaveLength(2);
    state.calls.length = 0;
    await catchUp(later(MINUTE));
    expect(state.calls).toEqual([]);
  });

  it("fetches earlier box scores newest first, within its request limit", async () => {
    const { provider, state } = shortSeason();
    state.gamesByDay["2026-10-01"] = [
      game("g-1", "final", "2026-10-01T23:00:00.000Z"),
      game("g-2", "final", "2026-10-02T01:30:00.000Z"),
    ];
    state.gamesByDay["2026-10-02"] = [game("g-3", "final", "2026-10-02T23:00:00.000Z")];
    // Finished last night: the live poll's to fetch, not ours.
    state.gamesByDay["2026-10-05"] = [game("g-4", "final", "2026-10-05T23:00:00.000Z")];
    const catchUp = createCatchUp(db, provider, { maxRequests: 10 });

    // One request for the season, seven for the schedule, two left for box scores.
    expect(await catchUp(NOW)).toMatchObject({
      scheduleComplete: true,
      boxScores: 2,
      boxScoresLeft: 1,
    });
    expect(boxCalls(state.calls)).toEqual(["box:g-3", "box:g-2"]);

    state.calls.length = 0;
    expect(await catchUp(NOW)).toMatchObject({ boxScores: 1, boxScoresLeft: 0 });
    expect(state.calls).toEqual(["box:g-1"]);
    expect(await db.select().from(playerGameStats)).toHaveLength(6);

    state.calls.length = 0;
    await catchUp(NOW);
    expect(state.calls).toEqual([]);
  });

  it("retries a box score that fails with a growing delay, without holding up the others", async () => {
    const { provider, state } = shortSeason();
    state.gamesByDay["2026-10-01"] = [
      game("g-1", "final", "2026-10-01T23:00:00.000Z"),
      game("g-2", "final", "2026-10-02T01:30:00.000Z"),
    ];
    state.failing.set("box:g-2", new ProviderError("invalid_response", "bad box score"));
    const catchUp = createCatchUp(db, provider, { maxRequests: 20 });

    const first = await catchUp(NOW);
    expect(first).toMatchObject({ boxScores: 1, boxScoresLeft: 1 });
    expect(first.failures).toHaveLength(1);

    state.calls.length = 0;
    expect((await catchUp(later(30_000))).failures).toHaveLength(0);
    expect(state.calls).toEqual([]);

    expect((await catchUp(later(MINUTE))).failures).toHaveLength(1);
    // Two failures in a row: the next try is two minutes later, not one.
    state.calls.length = 0;
    await catchUp(later(2 * MINUTE));
    expect(state.calls).toEqual([]);

    state.failing.clear();
    expect(await catchUp(later(3 * MINUTE))).toMatchObject({ boxScores: 1, boxScoresLeft: 0 });
  });

  it("fails as a whole when the provider is blocking us", async () => {
    const { provider, state } = shortSeason();
    state.gamesByDay["2026-10-01"] = [game("g-1", "final", "2026-10-01T23:00:00.000Z")];
    state.failing.set("box:g-1", new ProviderError("blocked", "403"));
    await expect(createCatchUp(db, provider, { maxRequests: 20 })(NOW)).rejects.toThrow(/403/);
  });

  it("refreshes a past day whose game was played while the server was off", async () => {
    const { provider, state } = shortSeason();
    state.gamesByDay["2026-10-02"] = [game("g-1", "scheduled", "2026-10-02T23:00:00.000Z")];
    const catchUp = createCatchUp(db, provider, { maxRequests: 20 });
    await catchUp(new Date("2026-10-02T16:00:00Z"));
    expect((await db.select().from(games))[0]).toMatchObject({ status: "scheduled" });

    // The server comes back four days later. The game has long been final.
    state.gamesByDay["2026-10-02"] = [game("g-1", "final", "2026-10-02T23:00:00.000Z")];
    state.calls.length = 0;
    const result = await createCatchUp(db, provider, { maxRequests: 20 })(
      new Date("2026-10-06T16:00:00Z"),
    );

    expect(result).toMatchObject({ staleDays: 1, boxScores: 1, boxScoresLeft: 0 });
    expect(state.calls).toEqual(["season", "games:2026-10-02", "box:g-1"]);
    expect((await db.select().from(games))[0]).toMatchObject({ status: "final" });
  });

  it("checks less and less often on a game the provider never updates", async () => {
    const { provider, state } = shortSeason();
    state.gamesByDay["2026-10-02"] = [game("g-1", "scheduled", "2026-10-02T23:00:00.000Z")];
    const catchUp = createCatchUp(db, provider, { maxRequests: 20 });
    await catchUp(new Date("2026-10-02T16:00:00Z"));
    state.calls.length = 0;

    const at = new Date("2026-10-06T16:00:00Z");
    const sinceReturn = (ms: number) => new Date(at.getTime() + ms);
    await catchUp(at);
    await catchUp(sinceReturn(30_000));
    await catchUp(sinceReturn(MINUTE));
    await catchUp(sinceReturn(2 * MINUTE));
    await catchUp(sinceReturn(3 * MINUTE));
    expect(gameCalls(state.calls)).toEqual([
      "games:2026-10-02",
      "games:2026-10-02",
      "games:2026-10-02",
    ]);
  });
});
