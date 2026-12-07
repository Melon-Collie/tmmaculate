import { describe, expect, it } from "vitest";
import type { LineupSlots } from "../contract.ts";
import {
  chanceToBeat,
  meanOf,
  playOut,
  type SimPlayer,
  type SimTeam,
  seeded,
  worthOfWaiting,
} from "./simulation.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RUNS = 20_000;

const slots = (open: Partial<LineupSlots>): LineupSlots => ({ G: 0, F: 0, C: 0, UTIL: 0, ...open });

/** A player with a game on each of the given days, sure to play unless told otherwise. */
const player = (
  history: number[],
  days: number[],
  extra: Partial<SimPlayer> & { plays?: number } = {},
): SimPlayer => ({
  positions: ["G"],
  history,
  waiting: null,
  games: days.map((day) => ({ at: day * DAY, plays: extra.plays ?? 1 })),
  ...extra,
});

const average = (team: SimTeam, seed = 1) => meanOf(playOut(team, RUNS, seeded(seed)));

describe("worthOfWaiting", () => {
  it("is the average of his games when only one is left", () => {
    expect([...worthOfWaiting(player([10, 20, 30], [1]))]).toEqual([20, 0]);
  });

  it("is more with a second game to turn the first down for", () => {
    // He keeps a first game of 20 or 30 and lets a 10 go for the average.
    const [two, one] = worthOfWaiting(player([10, 20, 30], [1, 3]));
    expect(one).toBe(20);
    expect(two).toBeCloseTo((20 + 20 + 30) / 3);
  });

  it("counts a game he may sit out for less", () => {
    expect(worthOfWaiting(player([10, 20, 30], [1], { plays: 0.5 }))[0]).toBe(10);
  });

  it("never counts a game worth less than nothing", () => {
    expect(worthOfWaiting(player([-4, 4], [1]))[0]).toBe(2);
  });

  it("goes by what a game in progress may come to, not by his history", () => {
    const live = { at: 0, plays: 1, outcomes: [40, 50] };
    expect(worthOfWaiting({ history: [10, 20, 30], games: [live] })[0]).toBe(45);
    // With a game after it, 40 is still better than waiting for an average night.
    const [both] = worthOfWaiting({ history: [10, 20, 30], games: [live, { at: DAY, plays: 1 }] });
    expect(both).toBe(45);
    // A newcomer's first game counts for what he has done in it.
    expect(worthOfWaiting({ history: [], games: [{ at: 0, plays: 1, outcomes: [12] }] })[0]).toBe(
      12,
    );
  });

  it("is nothing for a player who has never played", () => {
    expect([...worthOfWaiting(player([], [1, 2]))]).toEqual([0, 0, 0]);
  });
});

describe("playOut", () => {
  it("ends where it stands when nothing is left to play", () => {
    const finals = playOut({ open: slots({ G: 1 }), locked: 41.5, players: [] }, 5, seeded(1));
    expect([...finals]).toEqual([41.5, 41.5, 41.5, 41.5, 41.5]);
  });

  it("gives the same weeks for the same seed", () => {
    const team = { open: slots({ G: 1 }), locked: 0, players: [player([10, 20, 30], [1, 3])] };
    expect([...playOut(team, 50, seeded(7))]).toEqual([...playOut(team, 50, seeded(7))]);
    expect([...playOut(team, 50, seeded(7))]).not.toEqual([...playOut(team, 50, seeded(8))]);
  });

  it("averages a player's games when he has one left", () => {
    const team = { open: slots({ G: 1 }), locked: 5, players: [player([10, 20, 30], [1])] };
    expect(average(team)).toBeCloseTo(25, 0);
  });

  it("gets more out of a player with two games than his average", () => {
    const team = { open: slots({ G: 1 }), locked: 0, players: [player([10, 20, 30], [1, 3])] };
    expect(average(team)).toBeCloseTo(70 / 3, 0);
  });

  it("lets the bench's good night take the slot", () => {
    // The better of two last games: 10 once in nine, 20 three times, 30 five.
    const team = {
      open: slots({ UTIL: 1 }),
      locked: 0,
      players: [player([10, 20, 30], [1]), player([10, 20, 30], [1])],
    };
    expect(average(team)).toBeCloseTo(220 / 9, 0);
  });

  it("puts nobody in a slot he does not fit", () => {
    const center = player([50], [1], { positions: ["C"] });
    expect(average({ open: slots({ G: 1 }), locked: 0, players: [center] })).toBe(0);
    expect(average({ open: slots({ C: 1 }), locked: 0, players: [center] })).toBe(50);
    expect(average({ open: slots({ UTIL: 1 }), locked: 0, players: [center] })).toBe(50);
  });

  it("moves a player to the utility slot when another needs his", () => {
    const guard = player([30], [1]);
    const either = player([20], [1], { positions: ["G", "F"] });
    const second = player([10], [1]);
    const team = {
      open: slots({ G: 1, F: 1, UTIL: 1 }),
      locked: 0,
      players: [guard, either, second],
    };
    expect(average(team)).toBe(60);
  });

  it("counts nothing for a player who will not play", () => {
    const team = {
      open: slots({ G: 1 }),
      locked: 0,
      players: [player([40], [1, 2], { plays: 0 })],
    };
    expect(average(team)).toBe(0);
  });

  it("ends a game in progress somewhere among what it may come to", () => {
    const live = player([10, 20, 30], [], {
      games: [{ at: 0, plays: 1, outcomes: [44, 46] }],
    });
    const finals = playOut({ open: slots({ G: 1 }), locked: 0, players: [live] }, 400, seeded(5));
    expect([...new Set(finals)].sort((a, b) => a - b)).toEqual([44, 46]);
  });

  it("locks a finished game that beats what is to come", () => {
    const team = {
      open: slots({ G: 1 }),
      locked: 0,
      players: [player([10, 20, 30], [3], { waiting: 28 })],
    };
    expect([...new Set(playOut(team, 200, seeded(1)))]).toEqual([28]);
  });

  it("lets a finished game go that does not", () => {
    const team = {
      open: slots({ G: 1 }),
      locked: 0,
      players: [player([10, 20, 30], [3], { waiting: 12 })],
    };
    expect(average(team)).toBeCloseTo(20, 0);
  });

  it("keeps a finished game for the close when the player has no other", () => {
    const team = {
      open: slots({ G: 1 }),
      locked: 0,
      players: [player([10, 20, 30], [], { waiting: 12 })],
    };
    expect(average(team)).toBe(12);
  });

  it("does not spend the only slot on a game a teammate is likely to beat", () => {
    // 25 beats what its player can expect later, but not what the star can.
    const star = player([40, 50, 60], [5]);
    const other = player([10, 20, 30], [4], { waiting: 25 });
    const team = { open: slots({ G: 1 }), locked: 0, players: [star, other] };
    expect(average(team)).toBeCloseTo(50, 0);
  });

  it("knows a result that is in before a decision is due", () => {
    // The star's game is over hours before the other's next tip-off. When it
    // was a dud, the 25 is locked; when it was not, the slot is kept for it.
    const star = player([0, 60], [2]);
    const other = player([5], [3], { waiting: 25 });
    const finals = playOut(
      { open: slots({ G: 1 }), locked: 0, players: [star, other] },
      400,
      seeded(3),
    );
    expect([...new Set(finals)].sort((a, b) => a - b)).toEqual([25, 60]);
  });
});

describe("chanceToBeat", () => {
  const scores = (...values: number[]) => Float64Array.from(values);

  it("is the share of pairings the first team wins", () => {
    expect(chanceToBeat(scores(10, 30), scores(20, 20))).toBe(0.5);
    expect(chanceToBeat(scores(10, 30, 50), scores(20))).toBeCloseTo(2 / 3);
    expect(chanceToBeat(scores(50), scores(10, 20))).toBe(1);
    expect(chanceToBeat(scores(5), scores(10, 20))).toBe(0);
  });

  it("counts level scores half to each", () => {
    expect(chanceToBeat(scores(20), scores(20))).toBe(0.5);
    expect(chanceToBeat(scores(20, 30), scores(20, 10))).toBe(0.875);
  });

  it("adds up to one between the two", () => {
    const a = playOut(
      { open: slots({ G: 1 }), locked: 3, players: [player([10, 20, 30], [1, 3])] },
      500,
      seeded(1),
    );
    const b = playOut(
      { open: slots({ G: 1 }), locked: 0, players: [player([15, 25], [2])] },
      500,
      seeded(2),
    );
    expect(chanceToBeat(a, b) + chanceToBeat(b, a)).toBeCloseTo(1);
  });
});
