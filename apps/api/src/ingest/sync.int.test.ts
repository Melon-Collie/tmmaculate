import { asc, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "../db/client.ts";
import {
  games,
  playerExternalIds,
  playerGameStats,
  playerInjuries,
  players,
  statCorrections,
  teamExternalIds,
  teams,
} from "../db/schema.ts";
import { loadEnv } from "../env.ts";
import { LIVE_CHANNEL } from "../live/signal.ts";
import { MIGRATIONS_DIR } from "../paths.ts";
import {
  ProviderError,
  type ProviderInjury,
  type ProviderPlayerLine,
  type ProviderTeam,
  type StatsProvider,
} from "../providers/types.ts";
import {
  SyncError,
  syncBoxScore,
  syncGames,
  syncInjuries,
  syncRosters,
  syncTeams,
} from "./sync.ts";
import { fakeProvider, game, line, player } from "./testing.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

/** Every NOTIFY payload heard on the channel pages are told through. */
const heard: string[] = [];
let marks = 0;
/** What was heard since the last call: a marker sent now arrives after all of it. */
async function signals(): Promise<string[]> {
  const mark = `mark-${++marks}`;
  await db.execute(sql`select pg_notify(${LIVE_CHANNEL}, ${mark})`);
  await expect.poll(() => heard.includes(mark)).toBe(true);
  return heard.splice(0, heard.indexOf(mark) + 1).slice(0, -1);
}

beforeAll(async () => {
  await database.migrate(MIGRATIONS_DIR);
  await database.listen(LIVE_CHANNEL, (payload) => heard.push(payload));
});
afterAll(() => database.close());
beforeEach(async () => {
  await db.execute(sql`truncate teams, players, games restart identity cascade`);
});

/** Teams, rosters and the one game are synced; returns that game's id. */
async function syncedGame(provider: StatsProvider): Promise<number> {
  await syncTeams(db, provider);
  await syncRosters(db, provider);
  const { games: synced } = await syncGames(db, provider, "2026-12-04");
  const id = synced[0]?.id;
  if (id === undefined) throw new Error("no game was synced");
  return id;
}

const playerNamed = async (name: string) => {
  const rows = await db.select().from(players);
  const found = rows.find((row) => row.fullName === name);
  if (!found) throw new Error(`no player named ${name}`);
  return found;
};

/** Three hours after the tip-off of the one game. */
const SOON_AFTER = new Date("2026-12-05T03:00:00Z");

describe("syncTeams", () => {
  it("creates teams, then writes nothing when run again", async () => {
    const { provider } = fakeProvider();
    expect(await syncTeams(db, provider)).toEqual({ created: 2, updated: 0 });
    expect(await syncTeams(db, provider)).toEqual({ created: 0, updated: 0 });

    const rows = await db.select().from(teams).orderBy(asc(teams.name));
    expect(rows.map((row) => [row.abbreviation, row.location, row.name])).toEqual([
      ["BOS", "Boston", "Celtics"],
      ["DET", "Detroit", "Pistons"],
    ]);
  });

  it("updates a team whose details changed", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    (state.teams[1] as ProviderTeam).location = "Motor City";

    expect(await syncTeams(db, provider)).toEqual({ created: 0, updated: 1 });
    const rows = await db.select().from(teams).orderBy(asc(teams.name));
    expect(rows.map((row) => row.location)).toEqual(["Boston", "Motor City"]);
  });

  it("attaches a second provider to the same teams instead of duplicating them", async () => {
    await syncTeams(db, fakeProvider("first").provider);
    const second = fakeProvider("second");
    second.state.teams = [
      { ref: "999", abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { ref: "998", abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ];

    expect(await syncTeams(db, second.provider)).toEqual({ created: 0, updated: 0 });
    expect(await db.select().from(teams)).toHaveLength(2);
    expect(await db.select().from(teamExternalIds)).toHaveLength(4);
  });
});

describe("syncRosters", () => {
  it("refuses to run before teams are synced", async () => {
    await expect(syncRosters(db, fakeProvider().provider)).rejects.toThrow(SyncError);
  });

  it("creates players on their teams, then writes nothing when run again", async () => {
    const { provider } = fakeProvider();
    await syncTeams(db, provider);

    expect(await syncRosters(db, provider)).toEqual({ created: 3, updated: 0, released: 0 });
    expect(await syncRosters(db, provider)).toEqual({ created: 0, updated: 0, released: 0 });

    const sam = await playerNamed("Sam Fixture");
    expect(sam).toMatchObject({ position: "G", jersey: "7", birthDate: "1999-01-02" });
    const [celtics] = await db.select().from(teams).where(sql`${teams.name} = 'Celtics'`);
    expect(sam.teamId).toBe(celtics?.id);
  });

  it("writes down where a player was drafted, and keeps it when a provider does not say", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    const drafted = { ...player("p-sam", "Sam Fixture", "t-bos"), draft: { year: 2026, pick: 3 } };
    state.rosters["t-bos"] = [drafted, player("p-dev", "Devon Sample", "t-bos")];
    await syncRosters(db, provider);
    expect(await playerNamed("Sam Fixture")).toMatchObject({ draftYear: 2026, draftPick: 3 });
    expect(await playerNamed("Devon Sample")).toMatchObject({ draftYear: null, draftPick: null });

    // The same players from a source that knows nothing of the draft.
    state.rosters["t-bos"] = [
      player("p-sam", "Sam Fixture", "t-bos"),
      { ...player("p-dev", "Devon Sample", "t-bos"), draft: { year: 2025, pick: 40 } },
    ];
    expect(await syncRosters(db, provider)).toEqual({ created: 0, updated: 1, released: 0 });
    expect(await playerNamed("Sam Fixture")).toMatchObject({ draftYear: 2026, draftPick: 3 });
    expect(await playerNamed("Devon Sample")).toMatchObject({ draftYear: 2025, draftPick: 40 });
  });

  it("moves a traded player and clears the team of a released one", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    await syncRosters(db, provider);

    // Sam is traded to Detroit; Devon is waived.
    state.rosters["t-bos"] = [player("p-new", "Lee Placeholder", "t-bos")];
    state.rosters["t-det"]?.push(player("p-sam", "Sam Fixture", "t-det"));

    expect(await syncRosters(db, provider)).toEqual({ created: 1, updated: 1, released: 1 });
    const [pistons] = await db.select().from(teams).where(sql`${teams.name} = 'Pistons'`);
    expect((await playerNamed("Sam Fixture")).teamId).toBe(pistons?.id);
    expect((await playerNamed("Devon Sample")).teamId).toBeNull();
    // Still one row per player: nobody was duplicated.
    expect(await db.select().from(players)).toHaveLength(4);
  });

  it("changes nothing when any roster cannot be fetched", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    await syncRosters(db, provider);

    state.rosters["t-bos"] = [player("p-new", "Lee Placeholder", "t-bos")];
    delete state.rosters["t-det"];

    await expect(syncRosters(db, provider)).rejects.toThrow(ProviderError);
    expect(await db.select().from(players)).toHaveLength(3);
    expect((await playerNamed("Devon Sample")).teamId).not.toBeNull();
  });

  it("treats an empty roster as a bad response, not as a team with no players", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    await syncRosters(db, provider);
    state.rosters["t-bos"] = [];

    await expect(syncRosters(db, provider)).rejects.toThrow(SyncError);
    expect((await playerNamed("Sam Fixture")).teamId).not.toBeNull();
  });
});

describe("syncGames", () => {
  it("creates a game, then writes nothing when run again", async () => {
    const { provider } = fakeProvider();
    await syncTeams(db, provider);

    const first = await syncGames(db, provider, "2026-12-04");
    expect(first).toMatchObject({ created: 1, updated: 0 });
    expect(first.games).toEqual([{ id: expect.any(Number), status: "final" }]);
    expect(await syncGames(db, provider, "2026-12-04")).toMatchObject({ created: 0, updated: 0 });

    const [row] = await db.select().from(games);
    expect(row).toMatchObject({
      season: 2027,
      stage: "regular",
      gameDay: "2026-12-04",
      status: "final",
      homeScore: 107,
      awayScore: 98,
      period: null,
    });
    expect(row?.startsAt.toISOString()).toBe("2026-12-05T00:00:00.000Z");
  });

  it("follows a game from scheduled to live to final", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);

    state.games = [game("g-1", "scheduled")];
    await syncGames(db, provider, "2026-12-04");
    expect((await db.select().from(games))[0]).toMatchObject({
      status: "scheduled",
      homeScore: null,
    });

    state.games = [game("g-1", "live")];
    expect(await syncGames(db, provider, "2026-12-04")).toMatchObject({ created: 0, updated: 1 });
    expect((await db.select().from(games))[0]).toMatchObject({
      status: "live",
      period: 3,
      clock: "7:42",
    });

    state.games = [game("g-1", "final")];
    await syncGames(db, provider, "2026-12-04");
    expect(await db.select().from(games)).toHaveLength(1);
    expect((await db.select().from(games))[0]).toMatchObject({
      status: "final",
      period: null,
      clock: null,
    });
  });

  it("skips a game against a team from outside the league and syncs the rest", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    state.games = [
      { ...game("g-0", "final"), stage: "preseason", awayTeamRef: "t-touring-club" },
      game("g-1", "final"),
    ];

    expect(await syncGames(db, provider, "2026-12-04")).toMatchObject({ created: 1, skipped: 1 });
    expect(await db.select().from(games)).toHaveLength(1);
  });

  it("refuses to run before teams are synced", async () => {
    const { provider } = fakeProvider();
    await expect(syncGames(db, provider, "2026-12-04")).rejects.toThrow(/Sync teams first/);
    expect(await db.select().from(games)).toHaveLength(0);
  });
});

describe("syncBoxScore", () => {
  it("stores each player's line, then writes nothing when run again", async () => {
    const { provider } = fakeProvider();
    const gameId = await syncedGame(provider);

    expect(await syncBoxScore(db, provider, gameId)).toEqual({
      status: "final",
      lines: 2,
      changed: 2,
      corrections: 0,
    });
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ changed: 0, corrections: 0 });

    const sam = await playerNamed("Sam Fixture");
    const rows = await db.select().from(playerGameStats);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.playerId === sam.id)).toMatchObject({
      gameId,
      teamId: sam.teamId,
      starter: true,
      didNotPlay: false,
      minutes: 30,
      stats: { points: 20, rebounds: 5 },
      isFinal: true,
      sourceProvider: "fake",
    });
  });

  it("does not log corrections while a game is live", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    state.box.status = "live";
    await syncBoxScore(db, provider, gameId);

    (state.box.players[0] as ProviderPlayerLine).stats = { points: 24, rebounds: 6 };
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ changed: 1, corrections: 0 });

    // The game ends with the same numbers: lines become final, still no correction.
    state.box.status = "final";
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ changed: 0, corrections: 0 });
    expect(await db.select().from(statCorrections)).toHaveLength(0);
    const rows = await db.select().from(playerGameStats);
    expect(rows.every((row) => row.isFinal)).toBe(true);
  });

  it("settles a line the provider took out of the box score before the game ended", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    // At tip-off the box score lists Devon, who is not playing tonight.
    const inactive = { ...line("p-dev", "Devon Sample", "t-bos", {}), starter: false };
    state.box.status = "live";
    state.box.players.push({ ...inactive, didNotPlay: true, minutes: null });
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ lines: 3, changed: 3 });

    // By the end he is gone from it. His line stays as it was, and is final like the others.
    state.box.status = "final";
    state.box.players.pop();
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({
      lines: 2,
      changed: 0,
      corrections: 0,
    });
    const devon = await playerNamed("Devon Sample");
    const rows = await db.select().from(playerGameStats);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.isFinal)).toBe(true);
    expect(rows.find((row) => row.playerId === devon.id)).toMatchObject({
      didNotPlay: true,
      stats: {},
    });
    expect(await db.select().from(statCorrections)).toHaveLength(0);
  });

  it("logs a correction when a final line changes, with the values before and after", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    await syncBoxScore(db, provider, gameId);

    // The league takes a rebound away from Sam the next morning.
    (state.box.players[0] as ProviderPlayerLine).stats = { points: 20, rebounds: 4 };
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ changed: 1, corrections: 1 });

    const sam = await playerNamed("Sam Fixture");
    const corrections = await db.select().from(statCorrections);
    expect(corrections).toHaveLength(1);
    expect(corrections[0]).toMatchObject({
      gameId,
      playerId: sam.id,
      previous: { stats: { points: 20, rebounds: 5 }, minutes: 30 },
      current: { stats: { points: 20, rebounds: 4 }, minutes: 30 },
      sourceProvider: "fake",
    });
    const [stored] = await db
      .select()
      .from(playerGameStats)
      .where(sql`${playerGameStats.playerId} = ${sam.id}`);
    expect(stored?.stats).toEqual({ points: 20, rebounds: 4 });

    // Seeing the corrected line again is not a second correction.
    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ changed: 0, corrections: 0 });
    expect(await db.select().from(statCorrections)).toHaveLength(1);
  });

  it("creates a player it has never seen instead of dropping their line", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    state.box.players.push(line("p-callup", "Casey Callup", "t-det", { points: 2 }));

    expect(await syncBoxScore(db, provider, gameId, SOON_AFTER)).toMatchObject({
      lines: 3,
      changed: 3,
    });
    const callup = await playerNamed("Casey Callup");
    const [pistons] = await db.select().from(teams).where(sql`${teams.name} = 'Pistons'`);
    expect(callup).toMatchObject({ teamId: pistons?.id, position: null, birthDate: null });

    // The next roster sync fills in the details on the same row.
    state.rosters["t-det"]?.push(player("p-callup", "Casey Callup", "t-det"));
    await syncRosters(db, provider);
    expect(await playerNamed("Casey Callup")).toMatchObject({ id: callup.id, position: "G" });
    expect(await db.select().from(playerExternalIds)).toHaveLength(4);
  });

  it("does not put a player first seen in an old game on that game's team", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    state.box.players.push(line("p-gone", "Wes Waived", "t-det", { points: 2 }));

    await syncBoxScore(db, provider, gameId, new Date("2027-01-15T00:00:00Z"));
    expect(await playerNamed("Wes Waived")).toMatchObject({ teamId: null });
    expect(await db.select().from(playerGameStats)).toHaveLength(3);
  });

  it("brings the game's status up to date with the box score", async () => {
    const { provider, state } = fakeProvider();
    state.games = [game("g-1", "live")];
    const gameId = await syncedGame(provider);

    state.box.status = "final";
    await syncBoxScore(db, provider, gameId);
    expect((await db.select().from(games))[0]?.status).toBe("final");
  });

  it("stores nothing for a game that has no box score yet", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    state.box = { gameRef: "g-1", status: "scheduled", players: [] };

    expect(await syncBoxScore(db, provider, gameId)).toEqual({
      status: "scheduled",
      lines: 0,
      changed: 0,
      corrections: 0,
    });
    expect(await db.select().from(playerGameStats)).toHaveLength(0);
  });

  it("stores each line once when two syncs of a game run at the same time", async () => {
    const { provider } = fakeProvider();
    const gameId = await syncedGame(provider);

    const results = await Promise.all([
      syncBoxScore(db, provider, gameId),
      syncBoxScore(db, provider, gameId),
    ]);
    expect(results.map((r) => r.changed).sort()).toEqual([0, 2]);
    expect(await db.select().from(playerGameStats)).toHaveLength(2);
    expect(await db.select().from(statCorrections)).toHaveLength(0);
  });

  it("refuses a game the provider has no id for", async () => {
    const { provider } = fakeProvider();
    await expect(syncBoxScore(db, provider, 12345)).rejects.toThrow(SyncError);
  });

  it("stores nothing from a box score that names an unknown team", async () => {
    const { provider, state } = fakeProvider();
    const gameId = await syncedGame(provider);
    state.box.players.push(line("p-x", "Nobody Known", "t-unknown", { points: 1 }));

    await expect(syncBoxScore(db, provider, gameId)).rejects.toThrow(SyncError);
    expect(await db.select().from(playerGameStats)).toHaveLength(0);
  });
});

describe("syncInjuries", () => {
  function injury(playerRef: string | null, playerName: string, teamRef: string): ProviderInjury {
    return {
      playerRef,
      playerName,
      teamRef,
      status: "out",
      rawStatus: "Out",
      comment: `${playerName} is out.`,
      updatedAt: "2026-12-05T07:00:00.000Z",
      expectedReturn: "2026-12-12",
    };
  }

  async function withRosters() {
    const fake = fakeProvider();
    await syncTeams(db, fake.provider);
    await syncRosters(db, fake.provider);
    return fake;
  }

  it("stores the report, then writes nothing when run again", async () => {
    const { provider, state } = await withRosters();
    state.injuries = [injury("p-sam", "Sam Fixture", "t-bos")];

    expect(await syncInjuries(db, provider)).toEqual({
      listed: 1,
      created: 1,
      updated: 0,
      cleared: 0,
      unmatched: 0,
    });
    const sam = await playerNamed("Sam Fixture");
    const [row] = await db.select().from(playerInjuries);
    expect(row).toMatchObject({
      playerId: sam.id,
      status: "out",
      rawStatus: "Out",
      comment: "Sam Fixture is out.",
      expectedReturn: "2026-12-12",
      sourceProvider: "fake",
    });
    expect(row?.reportedAt?.toISOString()).toBe("2026-12-05T07:00:00.000Z");

    expect(await syncInjuries(db, provider)).toMatchObject({ created: 0, updated: 0, cleared: 0 });
    expect((await db.select().from(playerInjuries))[0]?.updatedAt).toEqual(row?.updatedAt);
  });

  it("updates a player whose status changed and clears one who is no longer listed", async () => {
    const { provider, state } = await withRosters();
    state.injuries = [
      injury("p-sam", "Sam Fixture", "t-bos"),
      injury("p-rory", "Rory Example", "t-det"),
    ];
    await syncInjuries(db, provider);

    state.injuries = [
      { ...injury("p-sam", "Sam Fixture", "t-bos"), status: "questionable", expectedReturn: null },
    ];
    expect(await syncInjuries(db, provider)).toMatchObject({ updated: 1, cleared: 1 });

    const rows = await db.select().from(playerInjuries);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "questionable", expectedReturn: null });
  });

  it("finds a player the report gives no id for by name on their team", async () => {
    const { provider, state } = await withRosters();
    state.injuries = [injury(null, "Rory Example", "t-det")];

    expect(await syncInjuries(db, provider)).toMatchObject({ created: 1, unmatched: 0 });
    const rory = await playerNamed("Rory Example");
    expect((await db.select().from(playerInjuries))[0]?.playerId).toBe(rory.id);
  });

  it("counts a player it cannot identify and stores the rest", async () => {
    const { provider, state } = await withRosters();
    state.injuries = [
      injury("p-not-synced-yet", "Nico Newcomer", "t-bos"),
      // Right name, wrong team.
      injury(null, "Rory Example", "t-bos"),
      injury("p-sam", "Sam Fixture", "t-bos"),
    ];

    expect(await syncInjuries(db, provider)).toMatchObject({
      listed: 3,
      created: 1,
      unmatched: 2,
    });
    expect(await db.select().from(playerInjuries)).toHaveLength(1);
  });

  it("leaves the stored report alone when the provider fails", async () => {
    const { provider, state } = await withRosters();
    state.injuries = [injury("p-sam", "Sam Fixture", "t-bos")];
    await syncInjuries(db, provider);

    state.failing.set("injuries", new ProviderError("unavailable", "down"));
    await expect(syncInjuries(db, provider)).rejects.toThrow(ProviderError);
    expect(await db.select().from(playerInjuries)).toHaveLength(1);
  });

  it("refuses a provider that has no injury report", async () => {
    const { provider } = await withRosters();
    const { getInjuries: _, ...withoutInjuries } = provider;
    await expect(syncInjuries(db, withoutInjuries)).rejects.toThrow(SyncError);
  });
});

describe("telling open pages", () => {
  const STATS = '{"stats":true}';

  it("says so when games or stat lines changed, once for each sync, and not when nothing did", async () => {
    const { provider, state } = fakeProvider();
    // Whatever the tests before this one left behind.
    await signals();
    const gameId = await syncedGame(provider);
    expect(await signals()).toEqual([STATS]);

    await syncGames(db, provider, "2026-12-04");
    expect(await signals()).toEqual([]);

    // Two lines written and the game's status with them: one signal.
    state.box.status = "live";
    await syncBoxScore(db, provider, gameId);
    expect(await signals()).toEqual([STATS]);

    await syncBoxScore(db, provider, gameId);
    expect(await signals()).toEqual([]);

    (state.box.players[0] as ProviderPlayerLine).stats = { points: 22 };
    await syncBoxScore(db, provider, gameId);
    expect(await signals()).toEqual([STATS]);

    // The same lines, now final: the status alone is worth telling.
    state.box.status = "final";
    await syncBoxScore(db, provider, gameId);
    expect(await signals()).toEqual([STATS]);
  });
});
