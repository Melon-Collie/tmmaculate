import { describe, expect, it } from "vitest";
import { byeNote } from "./SchedulePage.tsx";

describe("byeNote", () => {
  it("says nothing when the teams are even, or the weeks are not a number yet", () => {
    expect(byeNote(10, 14, 30)).toBe("");
    expect(byeNote(9, Number(""), 30)).toBe("");
    expect(byeNote(9, Number.NaN, 30)).toBe("");
  });

  it("says how often everyone sits out when the byes come out equal", () => {
    expect(byeNote(9, 18, 30)).toBe(" Every team sits out 2 weeks.");
    expect(byeNote(5, 5, 30)).toBe(" Every team sits out 1 week.");
  });

  it("warns of uneven byes and names the lengths that are even", () => {
    expect(byeNote(9, 14, 30)).toBe(
      " Over 14 weeks, 5 teams sit out 2 weeks and the other 4 only 1; 9 or 18 weeks would make it the same for everyone.",
    );
    expect(byeNote(9, 10, 30)).toBe(
      " Over 10 weeks, 1 team sits out 2 weeks and the other 8 only 1; 9 or 18 weeks would make it the same for everyone.",
    );
  });

  it("offers only lengths a season can have", () => {
    expect(byeNote(7, 3, 30)).toBe(
      " Over 3 weeks, 3 teams sit out a week and the other 4 never do; 7 weeks would make it the same for everyone.",
    );
    expect(byeNote(13, 28, 30)).toBe(
      " Over 28 weeks, 2 teams sit out 3 weeks and the other 11 only 2; 26 weeks would make it the same for everyone.",
    );
  });
});
