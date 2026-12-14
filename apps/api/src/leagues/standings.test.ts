import { describe, expect, it } from "vitest";
import { rankTeams } from "./standings.ts";

const teams = ["Ana", "Ben", "Cat", "Dee"].map((name, index) => ({ id: index + 1, name }));
const game = (homeTeamId: number, homeScore: number, awayTeamId: number, awayScore: number) => ({
  homeTeamId,
  awayTeamId,
  homeScore,
  awayScore,
});
const table = (results: ReturnType<typeof game>[]) =>
  rankTeams(teams, results).map(
    (row) => `${row.rank} ${row.team.name} ${row.wins}-${row.losses}-${row.ties}`,
  );

describe("rankTeams", () => {
  it("has everyone level before a game is played", () => {
    expect(table([])).toEqual(["1 Ana 0-0-0", "1 Ben 0-0-0", "1 Cat 0-0-0", "1 Dee 0-0-0"]);
  });

  it("counts a tie as half a win and adds up points both ways", () => {
    const rows = rankTeams(teams, [game(1, 3000, 2, 2000), game(3, 1500, 4, 1500)]);
    expect(rows.map((row) => `${row.rank} ${row.team.name}`)).toEqual([
      "1 Ana",
      "2 Cat",
      "2 Dee",
      "4 Ben",
    ]);
    expect(rows[0]).toMatchObject({ wins: 1, pointsFor: 3000, pointsAgainst: 2000 });
    expect(rows[1]).toMatchObject({ ties: 1, pointsFor: 1500, pointsAgainst: 1500 });
    expect(rows[3]).toMatchObject({ losses: 1, pointsFor: 2000, pointsAgainst: 3000 });
  });

  it("goes by the share of games won, then by points scored", () => {
    // Ana is 2-0, Ben 1-0 with fewer games; both have won all they played.
    expect(
      table([game(1, 100, 3, 50), game(1, 100, 4, 50), game(2, 300, 3, 50), game(4, 60, 3, 50)]),
    ).toEqual(["1 Ben 1-0-0", "2 Ana 2-0-0", "3 Dee 1-1-0", "4 Cat 0-3-0"]);
  });

  it("puts a team that has not played between a winner and a loser", () => {
    expect(table([game(1, 100, 2, 50)])).toEqual([
      "1 Ana 1-0-0",
      "2 Cat 0-0-0",
      "2 Dee 0-0-0",
      "4 Ben 0-1-0",
    ]);
  });

  describe("with head to head as the tiebreaker", () => {
    const byMeetings = (results: ReturnType<typeof game>[]) =>
      rankTeams(teams, results, "head_to_head").map((row) => `${row.rank} ${row.team.name}`);

    it("puts the team that won their game ahead of one that scored more", () => {
      // Ana and Ben are both 1-1. Ben scored far more, and lost to Ana.
      const results = [game(1, 100, 2, 90), game(2, 500, 3, 50), game(4, 120, 1, 110)];
      expect(
        rankTeams(teams, results)
          .map((row) => row.team.name)
          .slice(0, 3),
      ).toEqual(["Dee", "Ben", "Ana"]);
      expect(byMeetings(results)).toEqual(["1 Dee", "2 Ana", "3 Ben", "4 Cat"]);
    });

    it("looks at all the level teams at once, and then at points", () => {
      // Ana, Ben and Cat each beat one of the others and Dee; Dee beat nobody.
      const circle = [
        game(1, 100, 2, 95),
        game(2, 100, 3, 90),
        game(3, 200, 1, 90),
        game(1, 100, 4, 10),
        game(2, 100, 4, 10),
        game(3, 100, 4, 10),
      ];
      expect(byMeetings(circle)).toEqual(["1 Cat", "2 Ben", "3 Ana", "4 Dee"]);
    });

    it("puts a level team that met neither of two others between them", () => {
      // Ana, Ben and Cat are each 2-1. Ana beat Ben; Cat played only Dee.
      const results = [
        game(1, 100, 2, 90),
        game(1, 100, 4, 90),
        game(4, 100, 1, 90),
        game(2, 900, 4, 90),
        game(2, 900, 4, 90),
        game(3, 100, 4, 90),
        game(3, 100, 4, 90),
        game(4, 100, 3, 90),
      ];
      expect(byMeetings(results)).toEqual(["1 Ana", "2 Cat", "3 Ben", "4 Dee"]);
    });

    it("leaves teams that are level on everything sharing a rank", () => {
      expect(byMeetings([game(1, 100, 2, 100), game(3, 100, 4, 100)])).toEqual([
        "1 Ana",
        "1 Ben",
        "1 Cat",
        "1 Dee",
      ]);
    });
  });
});
