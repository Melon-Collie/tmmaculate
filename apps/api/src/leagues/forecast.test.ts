import { describe, expect, it } from "vitest";
import { chanceOfPlaying } from "./forecast.ts";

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
