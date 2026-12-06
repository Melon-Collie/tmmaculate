// The balldontlie adapter and the syncs, together: what the adapter leaves
// out (birth dates, starters, a reason for no minutes) has to be something
// the tables take.
import { readFile } from "node:fs/promises";
import { asc, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "../db/client.ts";
import { games, playerGameStats, playerInjuries, players, teams } from "../db/schema.ts";
import { loadEnv } from "../env.ts";
import { MIGRATIONS_DIR } from "../paths.ts";
import { createBalldontlieProvider } from "../providers/balldontlie.ts";
import { syncBoxScore, syncGames, syncInjuries, syncRosters, syncTeams } from "./sync.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  await db.execute(sql`truncate teams, players, games restart identity cascade`);
});

// biome-ignore lint/suspicious/noExplicitAny: fixtures are read as plain JSON
async function fixture(name: string): Promise<any> {
  const url = new URL(`../providers/fixtures/balldontlie/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}

/** A provider answering from the made-up fixtures, as the API would by URL. */
async function provider() {
  const stats = await fixture("stats-final");
  const boston = await fixture("players-active");
  // Detroit's roster is the players its lines in the box score belong to.
  const detroit = {
    data: stats.data
      .filter((row: { team: { id: number } }) => row.team.id === 9)
      .map((row: { player: object }) => row.player),
    meta: {},
  };
  const answers: [part: string, body: unknown][] = [
    ["/teams", await fixture("teams")],
    ["/players/active?team_ids%5B%5D=2", boston],
    ["/players/active?team_ids%5B%5D=9", detroit],
    ["/games?", await fixture("games")],
    ["/stats?game_ids%5B%5D=5001", stats],
    ["/player_injuries", await fixture("injuries")],
  ];
  return createBalldontlieProvider({
    now: () => new Date("2026-12-05T12:00:00Z"),
    getJson: async (url) => {
      const answer = answers.find(([part]) => url.includes(part));
      if (!answer) throw new Error(`no answer for ${url}`);
      return answer[1];
    },
  });
}

describe("syncing from balldontlie", () => {
  it("loads teams, players, games, a box score and injuries", async () => {
    const balldontlie = await provider();

    expect(await syncTeams(db, balldontlie)).toEqual({ created: 2, updated: 0 });
    expect(
      (await db.select().from(teams).orderBy(asc(teams.id))).map((t) => t.abbreviation),
    ).toEqual(["BOS", "DET"]);

    expect(await syncRosters(db, balldontlie)).toMatchObject({ created: 5, released: 0 });
    const roster = await db.select().from(players).orderBy(asc(players.fullName));
    expect(roster.map((p) => [p.fullName, p.position, p.birthDate])).toEqual([
      ["Devon Sample Jr.", "F-C", null],
      ["Kit Benchwarmer", "C", null],
      ["Lee Placeholder", null, null],
      ["Rory Example", "G-F", null],
      ["Sam Fixture", "G", null],
    ]);

    const day = await syncGames(db, balldontlie, "2026-12-04");
    expect(day).toMatchObject({ created: 3, skipped: 0 });
    const final = (await db.select().from(games)).find((game) => game.status === "final");
    if (!final) throw new Error("no final game");

    const box = await syncBoxScore(db, balldontlie, final.id);
    expect(box.lines).toBe(3);
    const lines = await db.select().from(playerGameStats);
    const byName = new Map(
      lines.map((row) => [roster.find((p) => p.id === row.playerId)?.fullName, row]),
    );
    expect(byName.get("Rory Example")).toMatchObject({ didNotPlay: false, minutes: 36 });
    expect(byName.get("Kit Benchwarmer")).toMatchObject({ didNotPlay: true, minutes: null });

    // Once more changes nothing.
    expect((await syncBoxScore(db, balldontlie, final.id)).changed).toBe(0);

    expect(await syncInjuries(db, balldontlie)).toMatchObject({ listed: 2, unmatched: 0 });
    const injuries = await db.select().from(playerInjuries);
    expect(injuries.map((injury) => injury.status).sort()).toEqual(["day_to_day", "out"]);
  });
});
