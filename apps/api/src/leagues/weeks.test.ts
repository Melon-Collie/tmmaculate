import { describe, expect, it } from "vitest";
import { addDays, closesAt, currentWeek, isDay, isWeek, lastClosedWeek, weekOf } from "./weeks.ts";

describe("weeks", () => {
  it("run from Monday to Sunday", () => {
    expect(weekOf("2026-11-30")).toBe("2026-11-30"); // a Monday
    expect(weekOf("2026-12-03")).toBe("2026-11-30");
    expect(weekOf("2026-12-06")).toBe("2026-11-30"); // the Sunday
    expect(weekOf("2026-12-07")).toBe("2026-12-07");
    expect(weekOf("2027-01-01")).toBe("2026-12-28"); // across a new year
  });

  it("know a week's name from other text", () => {
    expect(isWeek("2026-11-30")).toBe(true);
    expect(isWeek("2026-12-01")).toBe(false);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("12/01/2026")).toBe(false);
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
  });

  it("close at noon Eastern on the next Monday, summer or winter", () => {
    expect(closesAt("2026-11-30").toISOString()).toBe("2026-12-07T17:00:00.000Z");
    expect(closesAt("2026-10-19").toISOString()).toBe("2026-10-26T16:00:00.000Z");
    // The clocks go back on Sunday 2026-11-01, inside this week.
    expect(closesAt("2026-10-26").toISOString()).toBe("2026-11-02T17:00:00.000Z");
  });

  it("stay current until they close", () => {
    // Sunday night's late game ends after midnight Eastern; the week is still open.
    expect(currentWeek(new Date("2026-12-07T06:30:00Z"))).toBe("2026-11-30");
    expect(currentWeek(new Date("2026-12-07T16:59:59Z"))).toBe("2026-11-30");
    expect(currentWeek(new Date("2026-12-07T17:00:00Z"))).toBe("2026-12-07");
    expect(currentWeek(new Date("2026-12-10T02:00:00Z"))).toBe("2026-12-07");
    expect(lastClosedWeek(new Date("2026-12-07T17:00:00Z"))).toBe("2026-11-30");
    expect(lastClosedWeek(new Date("2026-12-07T16:00:00Z"))).toBe("2026-11-23");
  });
});
