import { describe, expect, it } from "vitest";
import { seasonLabel, vetoesNeeded } from "./trading.ts";

describe("vetoesNeeded", () => {
  it("is half of the teams that are not in the trade, rounded up", () => {
    expect(vetoesNeeded(3)).toBe(1);
    expect(vetoesNeeded(4)).toBe(1);
    expect(vetoesNeeded(5)).toBe(2);
    expect(vetoesNeeded(10)).toBe(4);
    expect(vetoesNeeded(12)).toBe(5);
  });

  it("is never none", () => {
    expect(vetoesNeeded(2)).toBe(1);
  });
});

describe("seasonLabel", () => {
  it("writes a season by both its years", () => {
    expect(seasonLabel(2027)).toBe("2026-27");
    expect(seasonLabel(2100)).toBe("2099-00");
  });
});
