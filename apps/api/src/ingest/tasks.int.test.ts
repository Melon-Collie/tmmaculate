import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "../db/client.ts";
import { games, playerGameStats, statCorrections } from "../db/schema.ts";
import { loadEnv } from "../env.ts";
import { MIGRATIONS_DIR } from "../paths.ts";
import { ProviderError, type ProviderPlayerLine, type StatsProvider } from "../providers/types.ts";
import { syncBoxScore, syncGames, syncRosters, syncTeams } from "./sync.ts";
import { createLivePoll, leagueDay, sweepCorrections, syncSchedule } from "./tasks.ts";
import { fakeProvider, game } from "./testing.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  await db.execute(sql`truncate teams, players, games restart identity cascade`);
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

describe("syncSchedule", () => {
  it("syncs teams first on an empty database, then yesterday through a week ahead", async () => {
    const { provider, state } = fakeProvider();
    state.games = [];
    state.gamesByDay["2026-12-04"] = [game("g-1", "final")];
    state.gamesByDay["2026-12-06"] = [game("g-2", "scheduled", "2026-12-07T00:00:00.000Z")];

    // Noon Eastern on December 5.
    const result = await syncSchedule(db, provider, new Date("2026-12-05T17:00:00Z"));

    expect(result).toEqual({ days: 9, games: 2, created: 2, updated: 0 });
    expect(state.calls).toEqual([
      "teams",
      "games:2026-12-04",
      "games:2026-12-05",
      "games:2026-12-06",
      "games:2026-12-07",
      "games:2026-12-08",
      "games:2026-12-09",
      "games:2026-12-10",
      "games:2026-12-11",
      "games:2026-12-12",
    ]);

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
