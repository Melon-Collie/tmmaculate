import { readFile } from "node:fs/promises";
import { DEFAULT_NBA_RULES, scoreStatLine } from "@tmmaculate/scoring";
import { describe, expect, it } from "vitest";
import { createBalldontlieProvider } from "./balldontlie.ts";
import { createProvider } from "./index.ts";
import { ProviderError } from "./types.ts";

// These fixtures are made up, in the shape balldontlie's API description
// gives (https://www.balldontlie.io/openapi/nba.yml). None is a real response.
async function fixture(name: string): Promise<unknown> {
  const url = new URL(`./fixtures/balldontlie/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}

const BASE = "https://api.balldontlie.io/nba/v1";
const NOW = new Date("2026-12-05T12:00:00Z");

/**
 * A provider whose requests are answered by `answer`, or with `answer` itself
 * when it is not a function; records the URLs asked for.
 */
function providerReturning(answer: unknown) {
  const urls: string[] = [];
  const provider = createBalldontlieProvider({
    now: () => NOW,
    getJson: async (url) => {
      urls.push(decodeURIComponent(url));
      return typeof answer === "function" ? answer(decodeURIComponent(url)) : answer;
    },
  });
  return { provider, urls };
}

/** Deep-clones a fixture and lets the test change it in one specific way. */
// biome-ignore lint/suspicious/noExplicitAny: fixtures are edited as plain JSON
async function changed(name: string, edit: (body: any) => void): Promise<unknown> {
  const body = structuredClone(await fixture(name));
  edit(body);
  return body;
}

async function rejection(promise: Promise<unknown>): Promise<ProviderError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

describe("getTeams", () => {
  it("returns the teams that play today, not the ones from the league's history", async () => {
    const { provider, urls } = providerReturning(await fixture("teams"));
    expect(await provider.getTeams()).toEqual([
      { ref: "2", abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { ref: "9", abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ]);
    expect(urls).toEqual([`${BASE}/teams`]);
  });

  it("refuses a current team with no name", async () => {
    const body = await changed("teams", (b) => {
      b.data[0].name = null;
    });
    const error = await rejection(providerReturning(body).provider.getTeams());
    expect(error.kind).toBe("invalid_response");
  });
});

describe("getSeason", () => {
  it("works out the season from the day, with no request", async () => {
    const { provider, urls } = providerReturning({});
    const season2027 = { year: 2027, startDay: "2026-10-01", endDay: "2027-06-30" };
    expect(await provider.getSeason("2026-12-05")).toEqual(season2027);
    expect(await provider.getSeason("2026-10-01")).toEqual(season2027);
    expect(await provider.getSeason("2027-06-30")).toEqual(season2027);
    expect(urls).toEqual([]);
  });

  it("gives the season that just ended for a day in the summer", async () => {
    const { provider } = providerReturning({});
    expect((await provider.getSeason("2026-08-15")).year).toBe(2026);
    expect((await provider.getSeason("2026-09-30")).year).toBe(2026);
  });

  it("refuses a day that is not YYYY-MM-DD", async () => {
    await expect(providerReturning({}).provider.getSeason("12/05/2026")).rejects.toThrow(TypeError);
  });
});

describe("getRoster", () => {
  it("returns a team's active players", async () => {
    const { provider, urls } = providerReturning(await fixture("players-active"));
    expect(await provider.getRoster("2")).toEqual([
      {
        ref: "101",
        fullName: "Sam Fixture",
        teamRef: "2",
        position: "G",
        jersey: "7",
        birthDate: null,
        draft: { year: 2020, pick: 9 },
      },
      {
        ref: "102",
        fullName: "Devon Sample Jr.",
        teamRef: "2",
        position: "F-C",
        jersey: "12",
        birthDate: null,
        draft: { year: 2026, pick: 41 },
      },
      {
        ref: "103",
        fullName: "Lee Placeholder",
        teamRef: "2",
        position: null,
        jersey: null,
        birthDate: null,
        draft: null,
      },
    ]);
    expect(urls).toEqual([`${BASE}/players/active?team_ids[]=2&per_page=100`]);
  });

  it("follows the cursor until there is none", async () => {
    const body = (await fixture("players-active")) as { data: unknown[] };
    const [first, ...rest] = body.data;
    const { provider, urls } = providerReturning((url: string) =>
      url.includes("cursor=101")
        ? { data: rest, meta: { per_page: 100 } }
        : { data: [first], meta: { next_cursor: 101, per_page: 100 } },
    );
    expect((await provider.getRoster("2")).map((player) => player.ref)).toEqual([
      "101",
      "102",
      "103",
    ]);
    expect(urls).toEqual([
      `${BASE}/players/active?team_ids[]=2&per_page=100`,
      `${BASE}/players/active?team_ids[]=2&per_page=100&cursor=101`,
    ]);
  });

  it("stops at an empty page even when it comes with a cursor", async () => {
    const { provider, urls } = providerReturning({ data: [], meta: { next_cursor: 5 } });
    expect(await provider.getRoster("2")).toEqual([]);
    expect(urls).toHaveLength(1);
  });

  it("gives up on a list that never ends", async () => {
    const body = (await fixture("players-active")) as { data: unknown[] };
    const { provider } = providerReturning({ data: body.data, meta: { next_cursor: 1 } });
    const error = await rejection(provider.getRoster("2"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain("does not end");
  });
});

describe("getGames", () => {
  it("returns the day's games as they stand", async () => {
    const { provider, urls } = providerReturning(await fixture("games"));
    expect(await provider.getGames("2026-12-04")).toEqual([
      {
        ref: "5001",
        season: 2027,
        stage: "regular",
        startsAt: "2026-12-05T00:30:00.000Z",
        status: "final",
        homeTeamRef: "2",
        awayTeamRef: "9",
        homeScore: 107,
        awayScore: 98,
        period: null,
        clock: null,
      },
      {
        ref: "5002",
        season: 2027,
        stage: "regular",
        startsAt: "2026-12-05T03:00:00.000Z",
        status: "live",
        homeTeamRef: "9",
        awayTeamRef: "2",
        homeScore: 61,
        awayScore: 58,
        period: 3,
        clock: "Q3 7:42",
      },
      {
        ref: "5003",
        season: 2027,
        stage: "regular",
        startsAt: "2026-12-05T03:30:00.000Z",
        status: "scheduled",
        homeTeamRef: "2",
        awayTeamRef: "9",
        homeScore: null,
        awayScore: null,
        period: null,
        clock: null,
      },
    ]);
    expect(urls).toEqual([`${BASE}/games?dates[]=2026-12-04&per_page=100`]);
  });

  it.each([
    ["postponed", "postponed"],
    ["suspended", "postponed"],
    ["canceled", "cancelled"],
    ["abandoned", "cancelled"],
    ["delayed", "scheduled"],
  ])("reads a game that is %s as %s", async (state, status) => {
    const body = await changed("games", (b) => {
      b.data = [b.data[2]];
      b.data[0].status_state = state;
    });
    const [game] = await providerReturning(body).provider.getGames("2026-12-04");
    expect(game?.status).toBe(status);
  });

  it("reads a game held up after it began as live", async () => {
    const body = await changed("games", (b) => {
      b.data = [b.data[1]];
      b.data[0].status_state = "delayed";
    });
    const [game] = await providerReturning(body).provider.getGames("2026-12-04");
    expect(game?.status).toBe("live");
  });

  it("refuses a status it does not know", async () => {
    const body = await changed("games", (b) => {
      b.data[0].status_state = "unknown";
    });
    const error = await rejection(providerReturning(body).provider.getGames("2026-12-04"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain('game 5001 has status "unknown"');
  });

  it("refuses a game that has started and has no score", async () => {
    const body = await changed("games", (b) => {
      b.data[0].home_team_score = null;
    });
    const error = await rejection(providerReturning(body).provider.getGames("2026-12-04"));
    expect(error.kind).toBe("invalid_response");
  });

  it("puts a game with no start time in the early evening of its day", async () => {
    const body = await changed("games", (b) => {
      b.data = [b.data[0]];
      b.data[0].datetime = null;
    });
    const [game] = await providerReturning(body).provider.getGames("2026-12-04");
    expect(game?.startsAt).toBe("2026-12-04T23:00:00.000Z");
  });

  it("leaves out a game between teams that are not in the league", async () => {
    const body = await changed("games", (b) => {
      b.data[0].home_team = { id: 90, conference: "", city: "Team", name: "Stars" };
    });
    const games = await providerReturning(body).provider.getGames("2026-12-04");
    expect(games.map((game) => game.ref)).toEqual(["5002", "5003"]);
  });

  it("tells the cup final and the playoffs from the regular season", async () => {
    const body = await changed("games", (b) => {
      b.data[0].ist_stage = "Championship";
      b.data[1].ist_stage = "West Semifinal";
      b.data[2].postseason = true;
    });
    const games = await providerReturning(body).provider.getGames("2026-12-04");
    expect(games.map((game) => game.stage)).toEqual(["cup_final", "regular", "playoffs"]);
  });

  it("asks which of an April day's games are play-in games", async () => {
    const all = await changed("games", (b) => {
      for (const game of b.data) game.date = "2027-04-14";
      b.data[2].postseason = true;
    });
    const playIn = await changed("games", (b) => {
      b.data = [b.data[0]];
    });
    const { provider, urls } = providerReturning((url: string) =>
      url.includes("season_type=playin") ? playIn : all,
    );
    const games = await provider.getGames("2027-04-14");
    expect(games.map((game) => game.stage)).toEqual(["play_in", "regular", "playoffs"]);
    expect(urls).toEqual([
      `${BASE}/games?dates[]=2027-04-14&per_page=100`,
      `${BASE}/games?dates[]=2027-04-14&season_type=playin&per_page=100`,
    ]);
  });
});

describe("getBoxScore", () => {
  it("returns every player's line of a finished game", async () => {
    const { provider, urls } = providerReturning(await fixture("stats-final"));
    const box = await provider.getBoxScore("5001");
    expect(box.gameRef).toBe("5001");
    expect(box.status).toBe("final");
    expect(box.players).toEqual([
      {
        playerRef: "201",
        playerName: "Rory Example",
        teamRef: "9",
        starter: false,
        didNotPlay: false,
        minutes: 36,
        stats: {
          points: 28,
          rebounds: 4,
          offensiveRebounds: 1,
          defensiveRebounds: 3,
          assists: 4,
          steals: 1,
          blocks: 1,
          turnovers: 4,
          personalFouls: 1,
          fieldGoalsMade: 10,
          fieldGoalsAttempted: 16,
          threePointersMade: 5,
          threePointersAttempted: 7,
          freeThrowsMade: 3,
          freeThrowsAttempted: 3,
        },
      },
      {
        playerRef: "202",
        playerName: "Kit Benchwarmer",
        teamRef: "9",
        starter: false,
        didNotPlay: true,
        minutes: null,
        stats: {},
      },
      expect.objectContaining({ playerRef: "101", teamRef: "2", minutes: 25 }),
    ]);
    expect(urls).toEqual([`${BASE}/stats?game_ids[]=5001&per_page=100`]);
  });

  it("gives lines the scoring package can score", async () => {
    const box = await providerReturning(await fixture("stats-final")).provider.getBoxScore("5001");
    const rory = box.players[0];
    // 28 + 4 * 1.2 + 4 * 1.5 + 3 + 3 - 4, by the default rules.
    expect(rory && scoreStatLine(rory.stats, DEFAULT_NBA_RULES)).toBeCloseTo(40.8);
  });

  it("rounds minutes that come with seconds", async () => {
    const body = await changed("stats-final", (b) => {
      b.data[0].min = "21:35";
      b.data[2].min = "21:29";
    });
    const box = await providerReturning(body).provider.getBoxScore("5001");
    expect(box.players.map((player) => player.minutes)).toEqual([22, null, 21]);
  });

  it("asks the game where it stands when nobody has a line yet", async () => {
    const scheduled = await fixture("game-scheduled");
    const empty = await fixture("stats-empty");
    const { provider, urls } = providerReturning((url: string) =>
      url.includes("/stats") ? empty : scheduled,
    );
    expect(await provider.getBoxScore("5003")).toEqual({
      gameRef: "5003",
      status: "scheduled",
      players: [],
    });
    expect(urls).toEqual([`${BASE}/stats?game_ids[]=5003&per_page=100`, `${BASE}/games/5003`]);
  });

  it("refuses a line that is missing a stat, and never scores it as zero", async () => {
    const body = await changed("stats-final", (b) => {
      b.data[0].stl = null;
    });
    const error = await rejection(providerReturning(body).provider.getBoxScore("5001"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain('Rory Example has no "stl"');
  });

  it("does not mind missing stats on the line of a player who sat out", async () => {
    const body = await changed("stats-final", (b) => {
      b.data[1].min = null;
      b.data[1].pts = null;
    });
    const box = await providerReturning(body).provider.getBoxScore("5001");
    expect(box.players[1]).toMatchObject({ didNotPlay: true, stats: {} });
  });

  it("refuses minutes it cannot read", async () => {
    const body = await changed("stats-final", (b) => {
      b.data[0].min = "DNP";
    });
    const error = await rejection(providerReturning(body).provider.getBoxScore("5001"));
    expect(error.kind).toBe("invalid_response");
  });
});

describe("getInjuries", () => {
  it("returns the injury report", async () => {
    const { provider, urls } = providerReturning(await fixture("injuries"));
    expect(await provider.getInjuries?.()).toEqual([
      {
        playerRef: "101",
        playerName: "Sam Fixture",
        teamRef: "2",
        status: "out",
        rawStatus: "Out",
        comment: "Dec 3: Fixture (ankle) is out for Friday's game.",
        updatedAt: null,
        expectedReturn: "2026-12-10",
      },
      {
        playerRef: "201",
        playerName: "Rory Example",
        teamRef: "9",
        status: "day_to_day",
        rawStatus: "Day-To-Day",
        comment: null,
        updatedAt: null,
        // "Jan 2", read in December, is next year's.
        expectedReturn: "2027-01-02",
      },
    ]);
    expect(urls).toEqual([`${BASE}/player_injuries?per_page=100`]);
  });

  it("keeps a return date that has only just gone by in this year", async () => {
    const body = await changed("injuries", (b) => {
      b.data[0].return_date = "Nov 28";
      b.data[1].return_date = "sometime";
    });
    const injuries = await providerReturning(body).provider.getInjuries?.();
    expect(injuries?.map((injury) => injury.expectedReturn)).toEqual(["2026-11-28", null]);
  });

  it("calls a status it does not know other, and keeps its wording", async () => {
    const body = await changed("injuries", (b) => {
      b.data[0].status = "Game Time Decision";
    });
    const [injury] = (await providerReturning(body).provider.getInjuries?.()) ?? [];
    expect(injury).toMatchObject({ status: "other", rawStatus: "Game Time Decision" });
  });

  it("leaves out a player the list says is available again", async () => {
    const body = await changed("injuries", (b) => {
      b.data[0].status = "Available";
    });
    const injuries = await providerReturning(body).provider.getInjuries?.();
    expect(injuries?.map((injury) => injury.playerRef)).toEqual(["201"]);
  });

  it("finds the team when the player only carries its id", async () => {
    const body = await changed("injuries", (b) => {
      b.data[0].player.team = undefined;
      b.data[0].player.team_id = 2;
      b.data[1].player.team = null;
    });
    const injuries = await providerReturning(body).provider.getInjuries?.();
    // The second player has no team at all and is left out.
    expect(injuries?.map((injury) => [injury.playerRef, injury.teamRef])).toEqual([["101", "2"]]);
  });
});

describe("createProvider", () => {
  it("refuses to make a balldontlie provider without a key", () => {
    expect(() => createProvider("balldontlie")).toThrow("BALLDONTLIE_API_KEY");
    expect(createProvider("balldontlie", { BALLDONTLIE_API_KEY: "a-key" }).id).toBe("balldontlie");
  });
});
