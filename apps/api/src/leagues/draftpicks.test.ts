import { describe, expect, it } from "vitest";
import {
  automaticPick,
  pickOfTurn,
  picksToCome,
  project,
  rankProspects,
  roundOfPick,
  turnOfPick,
} from "./draftpicks.ts";
import { toPositions } from "./positions.ts";

const turns = (teams: number, picks: number, order: "snake" | "linear") =>
  Array.from({ length: picks }, (_, index) => turnOfPick(index + 1, teams, order));

describe("turnOfPick", () => {
  it("turns around after every round of a snake draft", () => {
    expect(turns(4, 12, "snake")).toEqual([0, 1, 2, 3, 3, 2, 1, 0, 0, 1, 2, 3]);
  });

  it("keeps the same order in a linear draft", () => {
    expect(turns(3, 7, "linear")).toEqual([0, 1, 2, 0, 1, 2, 0]);
  });

  it("gives every team one pick in every round", () => {
    for (const order of ["snake", "linear"] as const) {
      for (let round = 0; round < 5; round++) {
        const picked = turns(7, 35, order).slice(round * 7, round * 7 + 7);
        expect([...picked].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
      }
    }
  });

  it("counts rounds from 1", () => {
    expect([1, 4, 5, 8, 9].map((pick) => roundOfPick(pick, 4))).toEqual([1, 1, 2, 2, 3]);
  });
});

describe("picksToCome", () => {
  it("is every pick when every team has room for all its rounds", () => {
    expect(picksToCome(0, 2, "snake", [2, 2, 2])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(picksToCome(4, 2, "snake", [1, 1, 0])).toEqual([5, 6]);
  });

  it("passes over a team whose roster is full, so a keeper costs its last pick", () => {
    // Three rounds for rosters of three; the second team keeps one player
    // and the third keeps two.
    expect(picksToCome(0, 3, "linear", [3, 2, 1])).toEqual([1, 2, 3, 4, 5, 7]);
    // In a snake draft the third team picks first in round two, and would
    // again there if it had room.
    expect(picksToCome(0, 3, "snake", [3, 2, 1])).toEqual([1, 2, 3, 5, 6, 7]);
  });

  it("counts room from where the draft stands", () => {
    // After pick 3 of the linear draft above, each team has one player more.
    expect(picksToCome(3, 3, "linear", [2, 1, 0])).toEqual([4, 5, 7]);
  });

  it("has nothing left when every roster is full or the rounds are used up", () => {
    expect(picksToCome(0, 3, "snake", [0, 0])).toEqual([]);
    expect(picksToCome(6, 3, "snake", [5, 5])).toEqual([]);
  });
});

describe("traded picks", () => {
  it("finds the pick a place in the order has in a round", () => {
    for (const order of ["snake", "linear"] as const) {
      for (let pick = 1; pick <= 21; pick++) {
        const round = roundOfPick(pick, 7);
        expect(pickOfTurn(round, turnOfPick(pick, 7, order), 7, order)).toBe(pick);
      }
    }
    expect(pickOfTurn(2, 0, 3, "snake")).toBe(6);
    expect(pickOfTurn(2, 0, 3, "linear")).toBe(4);
  });

  it("uses the room of the team that owns a pick now", () => {
    // The first team gave its first pick to the second, which fills up a
    // pick sooner and so is passed over at its own last one.
    expect(picksToCome(0, 2, "linear", [2, 2, 2], new Map([[1, 1]]))).toEqual([1, 2, 3, 4, 6]);
    // With room for three, the second team makes all three of its picks.
    expect(picksToCome(0, 2, "linear", [2, 3, 2], new Map([[1, 1]]))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("lets a pick go unused when its owner has no room left", () => {
    // The third team owns the first team's second-round pick but keeps a
    // full roster.
    expect(picksToCome(0, 2, "linear", [2, 2, 0], new Map([[4, 2]]))).toEqual([1, 2, 5]);
  });
});

/** A player with this many games behind him and this many points in them. */
/** A player listed at `label`: "G", or "G-F" for one with two positions. */
const player = (id: number, label: string | null, games: number, points: number) => ({
  id,
  name: `Player ${id}`,
  positions: toPositions(label),
  projection: games === 0 ? null : { pointsPerGame: points / games, games },
});

describe("project", () => {
  it("is the plain average when there is one season", () => {
    expect(project([{ back: 0, gamesPlayed: 4, fantasyPoints: 100 }])).toEqual({
      pointsPerGame: 25,
      games: 4,
    });
  });

  it("counts a game three times, twice or once by its season", () => {
    const seasons = [
      { back: 0, gamesPlayed: 2, fantasyPoints: 80 },
      { back: 1, gamesPlayed: 2, fantasyPoints: 20 },
      { back: 2, gamesPlayed: 4, fantasyPoints: 4 },
    ];
    // (3 x 80 + 2 x 20 + 1 x 4) / (3 x 2 + 2 x 2 + 1 x 4)
    expect(project(seasons)).toEqual({ pointsPerGame: 20.29, games: 8 });
  });

  it("lets a season count for as much as was played of it", () => {
    // Three hot games this season against seventy ordinary ones last season.
    const projection = project([
      { back: 0, gamesPlayed: 3, fantasyPoints: 180 },
      { back: 1, gamesPlayed: 70, fantasyPoints: 2100 },
    ]);
    expect(projection).toEqual({ pointsPerGame: 31.81, games: 73 });
  });

  it("uses whatever seasons a player has, and ignores older ones", () => {
    expect(project([{ back: 2, gamesPlayed: 10, fantasyPoints: 150 }])).toEqual({
      pointsPerGame: 15,
      games: 10,
    });
    expect(project([{ back: 3, gamesPlayed: 10, fantasyPoints: 150 }])).toBeNull();
    expect(project([{ back: 0, gamesPlayed: 0, fantasyPoints: 0 }])).toBeNull();
    expect(project([])).toBeNull();
  });
});

describe("rankProspects", () => {
  it("goes by projected points per game", () => {
    const ranked = rankProspects([player(1, "G", 20, 600), player(2, "F", 10, 400)]);
    expect(ranked.map((one) => one.id)).toEqual([2, 1]);
  });

  it("puts a player with a handful of games after those with a real sample", () => {
    const ranked = rankProspects([
      player(1, "G", 1, 70),
      player(2, "F", 20, 800),
      player(3, "C", 5, 150),
      player(4, "G", 4, 240),
      player(5, "F", 0, 0),
    ]);
    // 20 games is the most, so 5 are enough: 2 and 3 by average, then the
    // others by what they have scored in all.
    expect(ranked.map((one) => one.id)).toEqual([2, 3, 4, 1, 5]);
  });

  it("never asks for more than ten games, however many the busiest has", () => {
    const ranked = rankProspects([
      player(1, "G", 200, 6000),
      player(2, "F", 10, 400),
      player(3, "C", 9, 450),
    ]);
    expect(ranked.map((one) => one.id)).toEqual([2, 1, 3]);
  });

  it("falls back to the name when nobody has played", () => {
    const ranked = rankProspects([
      { ...player(1, "G", 0, 0), name: "Zed" },
      { ...player(2, "G", 0, 0), name: "Abe" },
    ]);
    expect(ranked.map((one) => one.name)).toEqual(["Abe", "Zed"]);
  });
});

describe("automaticPick", () => {
  const slots = { G: 1, F: 1, C: 1, UTIL: 0 };
  const free = [player(1, "G", 9, 90), player(2, "G", 9, 80), player(3, "C", 9, 70)];

  it("takes the first player on the wish list who is still free", () => {
    expect(automaticPick(free, [99, 3, 1], slots, [])?.id).toBe(3);
  });

  it("takes the best player left when the wish list is used up", () => {
    expect(automaticPick(free, [99], slots, [])?.id).toBe(1);
  });

  it("fills an empty lineup slot before doubling up on a position", () => {
    expect(automaticPick(free, [], slots, [["G"]])?.id).toBe(3);
  });

  it("takes anyone while a utility slot is open", () => {
    expect(automaticPick(free, [], { ...slots, UTIL: 1 }, [["G"]])?.id).toBe(1);
  });

  it("goes back to the best left once the lineup is full, or nobody fits", () => {
    expect(automaticPick(free, [], slots, [["G"], ["F"], ["C"]])?.id).toBe(1);
    expect(automaticPick(free, [], slots, [["G"], ["C"]])?.id).toBe(1);
  });

  it("counts a player with two positions at whichever one is needed", () => {
    // The wing can move to forward, so the guard slot is open for the best guard.
    expect(automaticPick(free, [], slots, [["G", "F"]])?.id).toBe(1);
    // With a forward already there he has to be the guard, and a center is what is missing.
    expect(automaticPick(free, [], slots, [["G", "F"], ["F"]])?.id).toBe(3);
    // A free player with two positions fills the one that is open.
    const wing = player(4, "F-G", 9, 95);
    expect(automaticPick([wing, ...free], [], slots, [["G"], ["C"]])?.id).toBe(4);
    expect(automaticPick([wing, ...free], [], slots, [["G"], ["F"]])?.id).toBe(3);
  });

  it("has nothing to take when nobody is left", () => {
    expect(automaticPick([], [4], slots, [])).toBeNull();
  });
});
