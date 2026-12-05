import { describe, expect, it } from "vitest";
import type { Position } from "../contract.ts";
import { automaticPick, rankProspects, roundOfPick, turnOfPick } from "./draftpicks.ts";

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

const player = (
  id: number,
  position: Position | null,
  gamesPlayed: number,
  fantasyPoints: number,
) => ({ id, name: `Player ${id}`, position, gamesPlayed, fantasyPoints });

describe("rankProspects", () => {
  it("goes by points per game", () => {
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
    // others by total.
    expect(ranked.map((one) => one.id)).toEqual([2, 3, 4, 1, 5]);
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
    expect(automaticPick(free, [], slots, ["G"])?.id).toBe(3);
  });

  it("takes anyone while a utility slot is open", () => {
    expect(automaticPick(free, [], { ...slots, UTIL: 1 }, ["G"])?.id).toBe(1);
  });

  it("goes back to the best left once the lineup is full, or nobody fits", () => {
    expect(automaticPick(free, [], slots, ["G", "F", "C"])?.id).toBe(1);
    expect(automaticPick(free, [], slots, ["G", "C"])?.id).toBe(1);
  });

  it("has nothing to take when nobody is left", () => {
    expect(automaticPick([], [4], slots, [])).toBeNull();
  });
});
