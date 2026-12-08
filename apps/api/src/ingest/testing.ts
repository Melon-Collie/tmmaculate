// Shared by the integration tests in this folder. Not used by the app.
import type {
  ProviderBoxScore,
  ProviderGame,
  ProviderInjury,
  ProviderPlayer,
  ProviderPlayerLine,
  ProviderSeason,
  ProviderTeam,
  StatsProvider,
} from "../providers/types.ts";
import { ProviderError } from "../providers/types.ts";

export function player(ref: string, fullName: string, teamRef: string): ProviderPlayer {
  return {
    ref,
    fullName,
    teamRef,
    position: "G",
    jersey: "7",
    birthDate: "1999-01-02",
    draft: null,
  };
}

export function game(
  ref: string,
  status: ProviderGame["status"],
  startsAt = "2026-12-05T00:00:00.000Z",
): ProviderGame {
  const started = status === "live" || status === "final";
  return {
    ref,
    season: 2027,
    stage: "regular",
    startsAt,
    status,
    homeTeamRef: "t-bos",
    awayTeamRef: "t-det",
    homeScore: started ? 107 : null,
    awayScore: started ? 98 : null,
    period: status === "live" ? 3 : null,
    clock: status === "live" ? "7:42" : null,
  };
}

export function line(
  playerRef: string,
  playerName: string,
  teamRef: string,
  stats: ProviderPlayerLine["stats"],
): ProviderPlayerLine {
  return { playerRef, playerName, teamRef, starter: true, didNotPlay: false, minutes: 30, stats };
}

/**
 * A provider backed by plain data that each test edits to stage a scenario.
 * It starts with two teams, three players, and one final game ("g-1") whose
 * box score has a line for Sam (Boston) and one for Rory (Detroit).
 */
export function fakeProvider(id = "fake") {
  const state = {
    teams: [
      { ref: "t-bos", abbreviation: "BOS", location: "Boston", name: "Celtics" },
      { ref: "t-det", abbreviation: "DET", location: "Detroit", name: "Pistons" },
    ] as ProviderTeam[],
    rosters: {
      "t-bos": [player("p-sam", "Sam Fixture", "t-bos"), player("p-dev", "Devon Sample", "t-bos")],
      "t-det": [player("p-rory", "Rory Example", "t-det")],
    } as Record<string, ProviderPlayer[]>,
    /** Returned for every day, unless `gamesByDay` has an entry for the day asked. */
    games: [game("g-1", "final")] as ProviderGame[],
    gamesByDay: {} as Record<string, ProviderGame[]>,
    /** Returned for every game, unless `boxes` has an entry for the game asked. */
    box: {
      gameRef: "g-1",
      status: "final",
      players: [
        line("p-sam", "Sam Fixture", "t-bos", { points: 20, rebounds: 5 }),
        line("p-rory", "Rory Example", "t-det", { points: 31, assists: 9 }),
      ],
    } as ProviderBoxScore,
    boxes: {} as Record<string, ProviderBoxScore>,
    season: { year: 2027, startDay: "2026-09-30", endDay: "2027-06-26" } as ProviderSeason,
    /** Seasons before that one. A day inside one of them gets it instead of `season`. */
    earlierSeasons: [] as ProviderSeason[],
    injuries: [] as ProviderInjury[],
    /**
     * Calls named here reject: "teams", "season", "roster:t-bos",
     * "games:2026-12-04", "box:g-1", "injuries".
     */
    failing: new Map<string, Error>(),
    /** Every call made, in order, in the same naming. */
    calls: [] as string[],
  };

  function call<T>(name: string, answer: () => T): T {
    state.calls.push(name);
    const failure = state.failing.get(name);
    if (failure) throw failure;
    return structuredClone(answer());
  }

  const provider: StatsProvider = {
    id,
    getTeams: async () => call("teams", () => state.teams),
    getSeason: async (day) =>
      call(
        "season",
        () =>
          state.earlierSeasons.find((one) => one.startDay <= day && day <= one.endDay) ??
          state.season,
      ),
    getInjuries: async () => call("injuries", () => state.injuries),
    getRoster: async (teamRef) =>
      call(`roster:${teamRef}`, () => {
        const roster = state.rosters[teamRef];
        if (!roster) throw new ProviderError("unavailable", `no roster for ${teamRef}`);
        return roster;
      }),
    getGames: async (day) => call(`games:${day}`, () => state.gamesByDay[day] ?? state.games),
    getBoxScore: async (gameRef) =>
      call(`box:${gameRef}`, () => state.boxes[gameRef] ?? { ...state.box, gameRef }),
  };
  return { provider, state };
}
