import { describe, expect, it } from "vitest";
import { roundRobin } from "./schedule.ts";

const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

describe("a round-robin schedule", () => {
  it.each([2, 3, 4, 5, 6, 9, 10, 12])("has every pair of %i teams meet once per cycle", (count) => {
    const teams = Array.from({ length: count }, (_, i) => i + 1);
    const rounds = count % 2 === 0 ? count - 1 : count;
    const weeks = roundRobin(teams, rounds);
    expect(weeks).toHaveLength(rounds);

    const met = new Map<string, number>();
    for (const week of weeks) {
      const playing = week.flatMap((pairing) => [pairing.home, pairing.away]);
      // Nobody plays twice in a week, and as many play as can.
      expect(new Set(playing).size).toBe(playing.length);
      expect(week).toHaveLength(Math.floor(count / 2));
      for (const { home, away } of week) {
        met.set(pairKey(home, away), (met.get(pairKey(home, away)) ?? 0) + 1);
      }
    }
    expect(met.size).toBe((count * (count - 1)) / 2);
    expect([...met.values()].every((times) => times === 1)).toBe(true);
  });

  it("gives each of an odd number of teams one week off per cycle", () => {
    const teams = [1, 2, 3, 4, 5];
    const off = roundRobin(teams, 5).map((week) => {
      const playing = new Set(week.flatMap((pairing) => [pairing.home, pairing.away]));
      return teams.filter((team) => !playing.has(team));
    });
    expect(off.every((sitting) => sitting.length === 1)).toBe(true);
    expect(new Set(off.flat()).size).toBe(5);
  });

  it("repeats the cycle with sides swapped when the season is longer", () => {
    const weeks = roundRobin([1, 2, 3, 4], 6);
    expect(weeks).toHaveLength(6);
    const first = weeks[0] ?? [];
    const fourth = weeks[3] ?? [];
    expect(fourth.map(({ home, away }) => ({ home: away, away: home }))).toEqual(first);
  });

  it("is the same every time, and stops short when asked for fewer weeks", () => {
    expect(roundRobin([7, 8, 9, 10], 2)).toEqual(roundRobin([7, 8, 9, 10], 2));
    expect(roundRobin([7, 8, 9, 10], 2)).toHaveLength(2);
    expect(roundRobin([1, 2], 3).map((week) => week.length)).toEqual([1, 1, 1]);
  });

  it("has nothing to pair with fewer than two teams", () => {
    expect(roundRobin([1], 2)).toEqual([[], []]);
  });
});
