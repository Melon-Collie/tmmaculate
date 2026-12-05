import { describe, expect, it } from "vitest";
import { bracketOrder, playoffRound, playoffWinner, roundsFor } from "./bracket.ts";

const none = new Set<number>();
const text = (round: ReturnType<typeof playoffRound>) =>
  `${round.pairs.map((pair) => `${pair.high}v${pair.low}`).join(" ")} | byes ${round.byes.join(",")}`;

describe("roundsFor", () => {
  it("is how many times the field halves", () => {
    expect([2, 3, 4, 5, 6, 8, 9, 16].map(roundsFor)).toEqual([1, 2, 2, 3, 3, 3, 4, 4]);
  });
});

describe("bracketOrder", () => {
  it("keeps the best seeds apart for as long as it can", () => {
    expect(bracketOrder(2)).toEqual([1, 2]);
    expect(bracketOrder(4)).toEqual([1, 4, 2, 3]);
    expect(bracketOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });
});

describe("a fixed bracket", () => {
  it("is 1 against 4 and 2 against 3 with four teams, then the winners", () => {
    expect(text(playoffRound(4, 1, false, none))).toBe("1v4 2v3 | byes ");
    expect(text(playoffRound(4, 2, false, new Set([1, 3])))).toBe("2v4 | byes ");
  });

  it("rests the top seeds in the first round when the field is not full", () => {
    expect(text(playoffRound(6, 1, false, none))).toBe("4v5 3v6 | byes 1,2");
    // 5 and 6 pull off upsets, and stay on the paths they started on.
    expect(text(playoffRound(6, 2, false, new Set([4, 3])))).toBe("1v5 2v6 | byes ");
    expect(text(playoffRound(6, 3, false, new Set([4, 3, 1, 6])))).toBe("2v5 | byes ");
    expect(text(playoffRound(3, 1, false, none))).toBe("2v3 | byes 1");
    expect(text(playoffRound(3, 2, false, new Set([2])))).toBe("1v3 | byes ");
    expect(text(playoffRound(5, 1, false, none))).toBe("4v5 | byes 1,2,3");
    expect(text(playoffRound(5, 2, false, new Set([4])))).toBe("1v5 2v3 | byes ");
  });

  it("is just a final with two teams", () => {
    expect(text(playoffRound(2, 1, false, none))).toBe("1v2 | byes ");
  });

  it("plays everyone exactly once a round until one is left, for any size", () => {
    for (let teams = 2; teams <= 16; teams++) {
      const out = new Set<number>();
      for (let round = 1; round <= roundsFor(teams); round++) {
        const { pairs, byes } = playoffRound(teams, round, false, out);
        const seen = [...pairs.flatMap((pair) => [pair.high, pair.low]), ...byes];
        expect(seen.sort((a, b) => a - b)).toEqual(
          Array.from({ length: teams }, (_, i) => i + 1).filter((seed) => !out.has(seed)),
        );
        // Byes only ever come in the first round.
        if (round > 1) expect(byes).toEqual([]);
        // The worse seed always wins here, the hardest case for the bracket.
        for (const pair of pairs) out.add(pair.high);
      }
      expect(out.size).toBe(teams - 1);
    }
  });
});

describe("a reseeded bracket", () => {
  it("starts like a fixed one", () => {
    expect(text(playoffRound(4, 1, true, none))).toBe("1v4 2v3 | byes ");
    expect(text(playoffRound(6, 1, true, none))).toBe("3v6 4v5 | byes 1,2");
    expect(text(playoffRound(8, 1, true, none))).toBe("1v8 2v7 3v6 4v5 | byes ");
  });

  it("gives the best seed left the worst seed left", () => {
    // After 5 and 6 win, a fixed bracket has 1 play 5. Reseeded, 1 gets 6.
    expect(text(playoffRound(6, 2, true, new Set([4, 3])))).toBe("1v6 2v5 | byes ");
    expect(text(playoffRound(8, 2, true, new Set([1, 2, 6, 5])))).toBe("3v8 4v7 | byes ");
    expect(text(playoffRound(8, 3, true, new Set([1, 2, 6, 5, 3, 7])))).toBe("4v8 | byes ");
  });

  it("plays everyone exactly once a round until one is left, for any size", () => {
    for (let teams = 2; teams <= 16; teams++) {
      const out = new Set<number>();
      for (let round = 1; round <= roundsFor(teams); round++) {
        const { pairs, byes } = playoffRound(teams, round, true, out);
        expect(pairs.length * 2 + byes.length).toBe(teams - out.size);
        if (round > 1) expect(byes).toEqual([]);
        for (const pair of pairs) out.add(pair.high);
      }
      expect(out.size).toBe(teams - 1);
    }
  });
});

describe("playoffWinner", () => {
  const side = (score: number, best: number, seed: number) => ({ score, best, seed });

  it("is the higher score", () => {
    expect(playoffWinner(side(100, 10, 4), side(99, 99, 1))).toEqual({
      winner: "home",
      tiebreak: null,
    });
    expect(playoffWinner(side(99, 99, 1), side(100, 10, 4)).winner).toBe("away");
  });

  it("is the best single game when the scores are level", () => {
    expect(playoffWinner(side(100, 40, 1), side(100, 45, 4))).toEqual({
      winner: "away",
      tiebreak: "best_game",
    });
  });

  it("is the better seed when that is level too", () => {
    expect(playoffWinner(side(100, 40, 4), side(100, 40, 1))).toEqual({
      winner: "away",
      tiebreak: "seed",
    });
    expect(playoffWinner(side(0, 0, 2), side(0, 0, 3)).winner).toBe("home");
  });
});
