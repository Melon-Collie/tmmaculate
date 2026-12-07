import { readFile } from "node:fs/promises";
import { DEFAULT_NBA_RULES, scoreStatLine } from "@tmmaculate/scoring";
import { describe, expect, it } from "vitest";
import { createEspnProvider } from "./espn.ts";
import { ProviderError } from "./types.ts";

async function fixture(name: string): Promise<unknown> {
  const url = new URL(`./fixtures/espn/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}

/** A provider whose every request is answered with `body`; records the URLs asked for. */
function providerReturning(body: unknown) {
  const urls: string[] = [];
  const provider = createEspnProvider({
    getJson: async (url) => {
      urls.push(url);
      return body;
    },
  });
  return { provider, urls };
}

/** Deep-clones a fixture and lets the test break it in one specific way. */
// biome-ignore lint/suspicious/noExplicitAny: fixtures are edited as plain JSON
async function broken(name: string, edit: (body: any) => void): Promise<unknown> {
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
  it("returns every team", async () => {
    const { provider, urls } = providerReturning(await fixture("teams"));
    expect(await provider.getTeams()).toEqual([
      { ref: "2", abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { ref: "8", abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ]);
    expect(urls).toEqual(["https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams"]);
  });

  it("converts ESPN's own abbreviations to the standard tricodes", async () => {
    const body = await broken("teams", (b) => {
      const [first, second] = b.sports[0].leagues[0].teams;
      first.team.abbreviation = "GS";
      second.team.abbreviation = "UTAH";
    });
    const teams = await providerReturning(body).provider.getTeams();
    expect(teams.map((team) => team.abbreviation)).toEqual(["GSW", "UTA"]);
  });
});

describe("getRoster", () => {
  it("returns players, with nulls for details ESPN leaves out", async () => {
    const { provider, urls } = providerReturning(await fixture("roster"));
    expect(await provider.getRoster("2")).toEqual([
      {
        ref: "9000001",
        fullName: "Sam Fixture",
        teamRef: "2",
        position: "G",
        jersey: "7",
        birthDate: "1998-09-02",
        draft: null,
      },
      {
        ref: "9000002",
        fullName: "Devon Sample Jr.",
        teamRef: "2",
        position: "C",
        jersey: "00",
        birthDate: "2003-01-15",
        draft: null,
      },
      {
        ref: "9000003",
        fullName: "Lee Placeholder",
        teamRef: "2",
        position: null,
        jersey: null,
        birthDate: null,
        draft: null,
      },
    ]);
    expect(urls[0]).toMatch(/\/teams\/2\/roster$/);
  });
});

describe("getSeason", () => {
  it("returns the season's year and its first and last day, in US Eastern time", async () => {
    const { provider, urls } = providerReturning(await fixture("scoreboard"));
    expect(await provider.getSeason("2026-12-04")).toEqual({
      year: 2027,
      startDay: "2026-09-30",
      endDay: "2027-06-26",
    });
    expect(urls[0]).toMatch(/\/scoreboard\?dates=20261204$/);
  });
});

describe("getGames", () => {
  it("asks for the day in ESPN's format", async () => {
    const { provider, urls } = providerReturning(await fixture("scoreboard"));
    await provider.getGames("2026-12-04");
    expect(urls[0]).toMatch(/\/scoreboard\?dates=20261204$/);
  });

  it("rejects a day that is not YYYY-MM-DD without making a request", async () => {
    const { provider, urls } = providerReturning(await fixture("scoreboard"));
    await expect(provider.getGames("12/04/2026")).rejects.toThrow(TypeError);
    expect(urls).toEqual([]);
  });

  it("maps final, live, scheduled and postponed games", async () => {
    const { provider } = providerReturning(await fixture("scoreboard"));
    expect(await provider.getGames("2026-12-04")).toEqual([
      {
        season: 2027,
        stage: "regular",
        ref: "401000001",
        startsAt: "2026-12-05T00:00:00.000Z",
        status: "final",
        homeTeamRef: "2",
        awayTeamRef: "8",
        homeScore: 107,
        awayScore: 98,
        period: null,
        clock: null,
      },
      {
        season: 2027,
        stage: "regular",
        ref: "401000002",
        startsAt: "2026-12-05T01:30:00.000Z",
        status: "live",
        homeTeamRef: "8",
        awayTeamRef: "2",
        homeScore: 61,
        awayScore: 58,
        period: 3,
        clock: "7:42",
      },
      {
        season: 2027,
        stage: "regular",
        ref: "401000003",
        startsAt: "2026-12-05T03:00:00.000Z",
        status: "scheduled",
        homeTeamRef: "2",
        awayTeamRef: "8",
        homeScore: null,
        awayScore: null,
        period: null,
        clock: null,
      },
      {
        season: 2027,
        stage: "regular",
        ref: "401000004",
        startsAt: "2026-12-05T00:30:00.000Z",
        status: "postponed",
        homeTeamRef: "8",
        awayTeamRef: "2",
        homeScore: null,
        awayScore: null,
        period: null,
        clock: null,
      },
    ]);
  });

  it("leaves out a game whose teams are not decided yet", async () => {
    const body = await broken("scoreboard", (b) => {
      // How ESPN lists a cup semifinal before the quarterfinals are played.
      const [home, away] = b.events[2].competitions[0].competitors;
      home.team = { id: "-1", abbreviation: "TBD" };
      away.team = { id: "-2", abbreviation: "TBD" };
    });
    const games = await providerReturning(body).provider.getGames("2026-12-04");
    expect(games.map((game) => game.ref)).toEqual(["401000001", "401000002", "401000004"]);
  });

  it("tells the parts of the season apart", async () => {
    const body = await broken("scoreboard", (b) => {
      b.events[0].season.type = 1;
      b.events[1].season.type = 5;
      b.events[2].season.type = 3;
      // The cup final is filed under the regular season; only its type marks it.
      b.events[3].competitions[0].type.abbreviation = "CC";
    });
    const games = await providerReturning(body).provider.getGames("2026-12-04");
    expect(games.map((game) => game.stage)).toEqual([
      "preseason",
      "play_in",
      "playoffs",
      "cup_final",
    ]);
  });

  it("leaves out All-Star games", async () => {
    const body = await broken("scoreboard", (b) => {
      const competition = b.events[1].competitions[0];
      competition.type.abbreviation = "ALLSTAR";
      competition.competitors[0].team.id = "132374";
      competition.competitors[1].team.id = "111386";
    });
    const games = await providerReturning(body).provider.getGames("2026-12-04");
    expect(games.map((game) => game.ref)).toEqual(["401000001", "401000003", "401000004"]);
  });

  it("fails loudly on a part of the season it does not know", async () => {
    const body = await broken("scoreboard", (b) => {
      b.events[0].season.type = 9;
    });
    const error = await rejection(providerReturning(body).provider.getGames("2026-12-04"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain("season type: 9");
  });

  it("fails loudly on a game state it does not know", async () => {
    const body = await broken("scoreboard", (b) => {
      b.events[0].status.type = { name: "STATUS_MYSTERY", state: "sideways" };
    });
    const error = await rejection(providerReturning(body).provider.getGames("2026-12-04"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain("STATUS_MYSTERY");
  });
});

describe("getBoxScore", () => {
  it("reads each stat by column key", async () => {
    const { provider, urls } = providerReturning(await fixture("summary-final"));
    const box = await provider.getBoxScore("401000001");

    expect(urls[0]).toMatch(/\/summary\?event=401000001$/);
    expect(box.gameRef).toBe("401000001");
    expect(box.status).toBe("final");
    expect(box.players).toHaveLength(3);
    expect(box.players[0]).toEqual({
      playerRef: "9000010",
      playerName: "Rory Example",
      teamRef: "8",
      starter: true,
      didNotPlay: false,
      minutes: 36,
      stats: {
        points: 28,
        fieldGoalsMade: 10,
        fieldGoalsAttempted: 16,
        threePointersMade: 5,
        threePointersAttempted: 7,
        freeThrowsMade: 3,
        freeThrowsAttempted: 3,
        rebounds: 4,
        assists: 4,
        turnovers: 1,
        steals: 1,
        blocks: 0,
        offensiveRebounds: 0,
        defensiveRebounds: 4,
        personalFouls: 1,
      },
    });
  });

  it("produces stat lines the scoring engine accepts", async () => {
    const { provider } = providerReturning(await fixture("summary-final"));
    const [rory] = (await provider.getBoxScore("401000001")).players;
    // 28 + 4*1.2 + 4*1.5 + 1*3 + 0*3 - 1
    expect(scoreStatLine(rory?.stats ?? {}, DEFAULT_NBA_RULES)).toBe(40.8);
  });

  it("gives a player who did not play an empty stat line", async () => {
    const { provider } = providerReturning(await fixture("summary-final"));
    const box = await provider.getBoxScore("401000001");
    expect(box.players[1]).toEqual({
      playerRef: "9000011",
      playerName: "Kit Benchwarmer",
      teamRef: "8",
      starter: false,
      didNotPlay: true,
      minutes: null,
      stats: {},
    });
  });

  it("leaves out a row with no player id, which ESPN keeps for a player it has dropped", async () => {
    const body = await broken("summary-final", (b) => {
      const table = b.boxscore.players[0].statistics[0];
      table.athletes.push({
        athlete: { links: [], shortName: "Gone" },
        starter: false,
        didNotPlay: false,
        stats: ["--", ...table.keys.slice(1).map(() => "0")],
      });
    });
    const original = providerReturning(await fixture("summary-final")).provider;
    expect(await providerReturning(body).provider.getBoxScore("401000001")).toEqual(
      await original.getBoxScore("401000001"),
    );
  });

  it("still reads correctly when ESPN reorders the columns", async () => {
    const body = await broken("summary-final", (b) => {
      for (const team of b.boxscore.players) {
        for (const table of team.statistics) {
          table.keys.reverse();
          for (const row of table.athletes) row.stats.reverse();
        }
      }
    });
    const original = providerReturning(await fixture("summary-final")).provider;
    const reordered = providerReturning(body).provider;
    expect(await reordered.getBoxScore("401000001")).toEqual(
      await original.getBoxScore("401000001"),
    );
  });

  it("returns no players for a game that has not started", async () => {
    const { provider } = providerReturning(await fixture("summary-scheduled"));
    expect(await provider.getBoxScore("401000003")).toEqual({
      gameRef: "401000003",
      status: "scheduled",
      players: [],
    });
  });

  it("fails loudly when a scoring column disappears", async () => {
    const body = await broken("summary-final", (b) => {
      const table = b.boxscore.players[0].statistics[0];
      const i = table.keys.indexOf("steals");
      table.keys.splice(i, 1);
      for (const row of table.athletes) if (row.stats.length) row.stats.splice(i, 1);
    });
    const error = await rejection(providerReturning(body).provider.getBoxScore("401000001"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain("steals");
  });

  it("fails loudly on a stat that is not a number, never scoring it as zero", async () => {
    const body = await broken("summary-final", (b) => {
      b.boxscore.players[0].statistics[0].athletes[0].stats[1] = "--";
    });
    const error = await rejection(providerReturning(body).provider.getBoxScore("401000001"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain("points for Rory Example");
  });

  it("fails loudly when the response shape changes", async () => {
    const body = await broken("summary-final", (b) => {
      delete b.header;
    });
    const error = await rejection(providerReturning(body).provider.getBoxScore("401000001"));
    expect(error.kind).toBe("invalid_response");
    expect(error.message).toContain("header");
  });
});

describe("getInjuries", () => {
  it("normalizes statuses and finds the player id in the profile link", async () => {
    const { provider } = providerReturning(await fixture("injuries"));
    expect(await provider.getInjuries?.()).toEqual([
      {
        playerRef: "9000001",
        playerName: "Sam Fixture",
        teamRef: "2",
        status: "out",
        rawStatus: "Out",
        comment: "Fixture is listed as out.",
        updatedAt: "2026-12-05T07:00:00.000Z",
        expectedReturn: "2026-12-12",
      },
      {
        playerRef: "9000002",
        playerName: "Devon Sample Jr.",
        teamRef: "2",
        status: "day_to_day",
        rawStatus: "Day-To-Day",
        comment: "Jr. is listed as day-to-day.",
        updatedAt: "2026-12-05T07:00:00.000Z",
        expectedReturn: null,
      },
      {
        // No profile link and a status type we have not seen before.
        playerRef: null,
        playerName: "Rory Example",
        teamRef: "8",
        status: "other",
        rawStatus: "Personal",
        comment: "Example is listed as personal.",
        updatedAt: "2026-12-05T07:00:00.000Z",
        expectedReturn: null,
      },
    ]);
  });
});
