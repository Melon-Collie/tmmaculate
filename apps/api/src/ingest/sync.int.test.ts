import { asc, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "../db/client.ts";
import {
  games,
  playerExternalIds,
  playerGameStats,
  players,
  statCorrections,
  teamExternalIds,
  teams,
} from "../db/schema.ts";
import { loadEnv } from "../env.ts";
import { MIGRATIONS_DIR } from "../paths.ts";
import {
  type ProviderBoxScore,
  ProviderError,
  type ProviderGame,
  type ProviderPlayer,
  type ProviderPlayerLine,
  type ProviderTeam,
  type StatsProvider,
} from "../providers/types.ts";
import { SyncError, syncBoxScore, syncGames, syncRosters, syncTeams } from "./sync.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  await db.execute(sql`truncate teams, players, games restart identity cascade`);
});

/** A provider backed by plain arrays that each test edits to stage a scenario. */
function fakeProvider(id = "fake") {
  const state = {
    teams: [
      { ref: "t-bos", abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { ref: "t-det", abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ] as ProviderTeam[],
    rosters: {
      "t-bos": [player("p-sam", "Sam Fixture", "t-bos"), player("p-dev", "Devon Sample", "t-bos")],
      "t-det": [player("p-rory", "Rory Example", "t-det")],
    } as Record<string, ProviderPlayer[]>,
    games: [game("g-1", "final")] as ProviderGame[],
    box: {
      gameRef: "g-1",
      status: "final",
      players: [
        line("p-sam", "Sam Fixture", "t-bos", { points: 20, rebounds: 5 }),
        line("p-rory", "Rory Example", "t-det", { points: 31, assists: 9 }),
      ],
    } as ProviderBoxScore,
  };
  const provider: StatsProvider = {
    id,
    getTeams: async () => structuredClone(state.teams),
    getRoster: async (teamRef) => {
      const roster = state.rosters[teamRef];
      if (!roster) throw new ProviderError("unavailable", `no roster for ${teamRef}`);
      return structuredClone(roster);
    },
    getGames: async () => structuredClone(state.games),
    getBoxScore: async () => structuredClone(state.box),
  };
  return { provider, state };
}

function player(ref: string, fullName: string, teamRef: string): ProviderPlayer {
  return { ref, fullName, teamRef, position: "G", jersey: "7", birthDate: "1999-01-02" };
}

function game(ref: string, status: ProviderGame["status"]): ProviderGame {
  const started = status === "live" || status === "final";
  return {
    ref,
    startsAt: "2026-12-05T00:00:00.000Z",
    status,
    homeTeamRef: "t-bos",
    awayTeamRef: "t-det",
    homeScore: started ? 107 : null,
    awayScore: started ? 98 : null,
    period: status === "live" ? 3 : null,
    clock: status === "live" ? "7:42" : null,
  };
}

function line(
  playerRef: string,
  playerName: string,
  teamRef: string,
  stats: ProviderPlayerLine["stats"],
): ProviderPlayerLine {
  return { playerRef, playerName, teamRef, starter: true, didNotPlay: false, minutes: 30, stats };
}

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

  it("refuses a game between teams it does not know, and stores nothing", async () => {
    const { provider, state } = fakeProvider();
    await syncTeams(db, provider);
    state.games = [game("g-1", "final"), { ...game("g-2", "final"), awayTeamRef: "t-unknown" }];

    await expect(syncGames(db, provider, "2026-12-04")).rejects.toThrow(SyncError);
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

    expect(await syncBoxScore(db, provider, gameId)).toMatchObject({ lines: 3, changed: 3 });
    const callup = await playerNamed("Casey Callup");
    const [pistons] = await db.select().from(teams).where(sql`${teams.name} = 'Pistons'`);
    expect(callup).toMatchObject({ teamId: pistons?.id, position: null, birthDate: null });

    // The next roster sync fills in the details on the same row.
    state.rosters["t-det"]?.push(player("p-callup", "Casey Callup", "t-det"));
    await syncRosters(db, provider);
    expect(await playerNamed("Casey Callup")).toMatchObject({ id: callup.id, position: "G" });
    expect(await db.select().from(playerExternalIds)).toHaveLength(4);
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
