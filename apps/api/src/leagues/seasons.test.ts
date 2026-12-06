import { describe, expect, it } from "vitest";
import { seasonAt } from "./seasons.ts";

describe("seasonAt", () => {
  it("names a season by the year it ends in", () => {
    expect(seasonAt(new Date("2026-12-05T18:00:00Z"))).toBe(2027);
    expect(seasonAt(new Date("2027-03-01T18:00:00Z"))).toBe(2027);
  });

  it("turns over on the first of July, US Eastern time", () => {
    expect(seasonAt(new Date("2027-06-30T18:00:00Z"))).toBe(2027);
    // Still June in New York.
    expect(seasonAt(new Date("2027-07-01T03:00:00Z"))).toBe(2027);
    expect(seasonAt(new Date("2027-07-01T05:00:00Z"))).toBe(2028);
  });
});
