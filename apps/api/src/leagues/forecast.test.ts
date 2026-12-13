import { describe, expect, it } from "vitest";
import { type Checked, chanceOfPlaying, recordOf } from "./forecast.ts";

describe("chanceOfPlaying", () => {
  const day = "2026-12-02";

  it("is close to certain for a player who has not missed a game", () => {
    expect(chanceOfPlaying(Array(8).fill(true), null, day)).toBe(0.95);
  });

  it("comes back quickly after an absence, and stays low for one who rarely plays", () => {
    const backTwoGames = [true, true, false, false, false, false, false, false];
    expect(chanceOfPlaying(backTwoGames, null, day)).toBeGreaterThan(0.6);
    expect(chanceOfPlaying([...backTwoGames].reverse(), null, day)).toBeLessThan(0.05);
    expect(chanceOfPlaying(Array(8).fill(false), null, day)).toBe(0);
    expect(chanceOfPlaying([], null, day)).toBe(0);
  });

  it("goes by the injury report for a player who is on it", () => {
    const healthy = Array(8).fill(true);
    const listed = (status: "out" | "questionable" | "probable", expectedReturn: string | null) =>
      chanceOfPlaying(healthy, { status, expectedReturn }, day);
    expect(listed("out", null)).toBe(0);
    expect(listed("questionable", null)).toBe(0.5);
    expect(listed("probable", null)).toBe(0.85);
    // Out, but expected back by the day of the game.
    expect(listed("out", "2026-12-03")).toBe(0);
    expect(listed("out", "2026-12-02")).toBe(0.5);
  });
});

describe("recordOf", () => {
  const checked = (chance: number, home: number, away: number): Checked => ({
    chance,
    forecast: { home: 100, away: 90 },
    score: { home, away },
  });

  it("counts how often the favorite won, by how sure the forecast was", () => {
    const record = recordOf([
      checked(0.64, 110, 90),
      checked(0.36, 80, 95),
      checked(0.69, 80, 100),
      checked(0.95, 120, 90),
      checked(1, 120, 90),
    ]);
    expect(record.matchups).toBe(5);
    expect(record.favorites).toEqual({ matchups: 5, won: 4 });
    expect(record.bands).toEqual([
      { from: 0.6, to: 0.7, matchups: 3, won: 2 },
      { from: 0.9, to: 1, matchups: 2, won: 2 },
    ]);
  });

  it("leaves an even forecast and a tie out of the favorites, not out of the scores", () => {
    const record = recordOf([checked(0.5, 110, 90), checked(0.8, 95, 95)]);
    expect(record).toEqual({
      matchups: 2,
      favorites: { matchups: 0, won: 0 },
      bands: [],
      // 10, 0, 5 and 5 points off.
      scoreError: 5,
    });
    expect(recordOf([]).scoreError).toBeNull();
  });
});
