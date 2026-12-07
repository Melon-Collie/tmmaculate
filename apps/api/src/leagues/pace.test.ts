import { DEFAULT_NBA_RULES, type ScoringRules } from "@tmmaculate/scoring";
import { describe, expect, it } from "vitest";
import { finishedLike, headingFor, shareLeft } from "./pace.ts";

describe("shareLeft", () => {
  const tipOff = new Date("2026-12-02T00:00:00Z");
  const game = (period: number | null, clock: string | null) => ({
    period,
    clock,
    startsAt: tipOff,
  });
  const later = (minutes: number) => new Date(tipOff.getTime() + minutes * 60 * 1000);

  it("goes from the whole game at the tip-off to none of it at the end", () => {
    expect(shareLeft(game(1, "12:00"), tipOff)).toBe(1);
    expect(shareLeft(game(1, "6:00"), tipOff)).toBe(0.875);
    expect(shareLeft(game(3, "12:00"), tipOff)).toBe(0.5);
    expect(shareLeft(game(4, "3:00"), tipOff)).toBe(0.0625);
    expect(shareLeft(game(4, "0:00"), tipOff)).toBe(0);
  });

  it("reads the clock however it is written", () => {
    expect(shareLeft(game(3, "Q3 7:30"), tipOff)).toBeCloseTo(19.5 / 48);
    expect(shareLeft(game(4, "42.0"), tipOff)).toBeCloseTo(0.7 / 48);
    expect(shareLeft(game(4, "0:42.0"), tipOff)).toBeCloseTo(0.7 / 48);
    // Words without a time are said between periods.
    expect(shareLeft(game(2, "Half"), tipOff)).toBe(0.5);
    expect(shareLeft(game(3, "End of 3rd"), tipOff)).toBe(0.25);
    // A period and no clock: half the period, for want of better.
    expect(shareLeft(game(2, null), tipOff)).toBe(0.625);
  });

  it("has only the overtime itself left in overtime", () => {
    expect(shareLeft(game(5, "5:00"), tipOff)).toBeCloseTo(5 / 48);
    expect(shareLeft(game(6, "1:00"), tipOff)).toBeCloseTo(1 / 48);
  });

  it("goes by the time since the tip-off when it was not told the period", () => {
    expect(shareLeft(game(null, null), later(0))).toBe(1);
    expect(shareLeft(game(null, null), later(72))).toBe(0.5);
    expect(shareLeft(game(null, null), later(75))).toBe(0.5);
    // Never quite over while the game is still said to be on.
    expect(shareLeft(game(null, null), later(300))).toBe(0.1);
  });
});

describe("finishedLike", () => {
  const rules: ScoringRules = {
    ...DEFAULT_NBA_RULES,
    weights: { points: 1, rebounds: 1, steals: 3 },
    bonuses: [
      {
        name: "Double-double",
        points: 5,
        required: 2,
        conditions: [
          { stat: "points", atLeast: 10 },
          { stat: "rebounds", atLeast: 10 },
        ],
      },
    ],
  };

  it("adds the share of a usual game that is still to play to what he has", () => {
    // 20 points at the half, and a usual night of 30: 15 more.
    expect(finishedLike({ points: 20 }, { points: 30 }, 0.5, rules)).toBe(35);
    expect(finishedLike({ points: 20 }, { points: 30 }, 0, rules)).toBe(20);
    expect(finishedLike({}, { points: 30, rebounds: 4 }, 1, rules)).toBe(34);
  });

  it("counts part of a steal for part of its points", () => {
    expect(finishedLike({ points: 10 }, { steals: 1 }, 0.25, rules)).toBe(10.75);
  });

  it("gives a bonus when the line he is heading for earns it", () => {
    // 8 and 8 at the half, heading for 14 and 12.
    expect(finishedLike({ points: 8, rebounds: 8 }, { points: 12, rebounds: 8 }, 0.5, rules)).toBe(
      14 + 12 + 5,
    );
    // Heading for 14 and 9.
    expect(finishedLike({ points: 8, rebounds: 8 }, { points: 12, rebounds: 2 }, 0.5, rules)).toBe(
      14 + 9,
    );
  });
});

describe("headingFor", () => {
  it("is one ending for each of his usual games, or the game as it stands", () => {
    const usual = [{ points: 30 }, { points: 10 }];
    expect(headingFor({ points: 20 }, usual, 0.5, DEFAULT_NBA_RULES)).toEqual([35, 25]);
    expect(headingFor({ points: 20 }, [], 0.5, DEFAULT_NBA_RULES)).toEqual([20]);
  });
});
