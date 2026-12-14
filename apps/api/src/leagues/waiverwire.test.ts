import { describe, expect, it } from "vitest";
import { clearingRun, runAfter, runAtOrAfter, runAtOrBefore } from "./waiverwire.ts";
import { nextClaim } from "./waiving.ts";

const at = (iso: string) => new Date(iso);
const iso = (moment: Date | null) => moment?.toISOString() ?? null;

describe("the daily run", () => {
  it("is at 8 in the morning Eastern, winter and summer", () => {
    expect(iso(runAtOrAfter(at("2026-12-01T03:00:00Z"), 8))).toBe("2026-12-01T13:00:00.000Z");
    expect(iso(runAtOrAfter(at("2026-12-01T13:00:00Z"), 8))).toBe("2026-12-01T13:00:00.000Z");
    expect(iso(runAtOrAfter(at("2026-12-01T13:00:01Z"), 8))).toBe("2026-12-02T13:00:00.000Z");
    expect(iso(runAtOrAfter(at("2026-10-20T20:00:00Z"), 8))).toBe("2026-10-21T12:00:00.000Z");
  });

  it("goes by the Eastern day, not the UTC one", () => {
    // 02:00 UTC on the 2nd is still the evening of the 1st in New York.
    expect(iso(runAtOrAfter(at("2026-12-02T02:00:00Z"), 8))).toBe("2026-12-02T13:00:00.000Z");
    expect(iso(runAtOrBefore(at("2026-12-02T02:00:00Z"), 8))).toBe("2026-12-01T13:00:00.000Z");
  });

  it("keeps its hour across a change of the clocks", () => {
    // Clocks go back on 1 November 2026 and forward on 14 March 2027.
    expect(iso(runAtOrAfter(at("2026-10-31T20:00:00Z"), 8))).toBe("2026-11-01T13:00:00.000Z");
    expect(iso(runAtOrAfter(at("2027-03-13T20:00:00Z"), 8))).toBe("2027-03-14T12:00:00.000Z");
  });

  it("settles a claim made on the stroke of one at the next", () => {
    expect(iso(runAfter(at("2026-12-01T12:59:59Z"), 8))).toBe("2026-12-01T13:00:00.000Z");
    expect(iso(runAfter(at("2026-12-01T13:00:00Z"), 8))).toBe("2026-12-02T13:00:00.000Z");
    expect(iso(runAtOrBefore(at("2026-12-01T13:00:00Z"), 8))).toBe("2026-12-01T13:00:00.000Z");
    expect(iso(runAtOrBefore(at("2026-12-01T12:59:59Z"), 8))).toBe("2026-11-30T13:00:00.000Z");
  });
});

describe("a league's own hour", () => {
  it("moves the run to it, Eastern", () => {
    // Midnight Eastern is 05:00 UTC in winter; 23 is 04:00 the next day.
    expect(iso(runAfter(at("2026-12-01T03:00:00Z"), 0))).toBe("2026-12-01T05:00:00.000Z");
    expect(iso(runAfter(at("2026-12-01T05:00:00Z"), 0))).toBe("2026-12-02T05:00:00.000Z");
    expect(iso(runAtOrBefore(at("2026-12-01T03:00:00Z"), 23))).toBe("2026-11-30T04:00:00.000Z");
    expect(iso(runAtOrAfter(at("2026-12-01T12:00:00Z"), 23))).toBe("2026-12-02T04:00:00.000Z");
  });
});

describe("clearingRun", () => {
  const league = {
    id: 1,
    waivers: "rolling",
    freeAgents: "open",
    waiverDays: 2,
    waiverHour: 8,
  } as const;

  it("is the first run after the league's days on waivers", () => {
    expect(iso(clearingRun(league, at("2026-11-29T20:00:00Z")))).toBe("2026-12-02T13:00:00.000Z");
    // Let go at a run: exactly that many days later.
    expect(iso(clearingRun(league, at("2026-11-30T13:00:00Z")))).toBe("2026-12-02T13:00:00.000Z");
    expect(iso(clearingRun({ ...league, waiverDays: 7 }, at("2026-11-30T13:00:00Z")))).toBe(
      "2026-12-07T13:00:00.000Z",
    );
  });

  it("is never, with no days or no waivers", () => {
    expect(clearingRun({ ...league, waiverDays: 0 }, at("2026-11-29T20:00:00Z"))).toBeNull();
    expect(clearingRun({ ...league, waivers: "none" }, at("2026-11-29T20:00:00Z"))).toBeNull();
  });
});

describe("nextClaim", () => {
  const claim = (id: number, teamId: number, rank: number, bid = 0) => ({ id, teamId, rank, bid });
  const order = [30, 10, 20];

  it("by priority, is what the team at the front wants most", () => {
    const claims = [claim(1, 10, 1), claim(2, 20, 1), claim(3, 30, 2), claim(4, 30, 1)];
    expect(nextClaim(claims, order, "rolling")?.id).toBe(4);
    expect(nextClaim(claims.slice(0, 2), order, "rolling")?.id).toBe(1);
    // A bid means nothing there.
    expect(nextClaim([claim(1, 20, 1, 50), claim(2, 10, 1)], order, "rolling")?.id).toBe(2);
  });

  it("by bids, is the highest, then the team ahead, then what it wants more", () => {
    const claims = [claim(1, 30, 1, 5), claim(2, 20, 1, 9), claim(3, 10, 2, 9), claim(4, 10, 1, 9)];
    expect(nextClaim(claims, order, "faab")?.id).toBe(4);
    expect(nextClaim(claims.slice(0, 2), order, "faab")?.id).toBe(2);
    expect(nextClaim([claim(7, 20, 1), claim(6, 20, 1)], order, "faab")?.id).toBe(6);
  });

  it("is nothing when no claims are left", () => {
    expect(nextClaim([], order, "faab")).toBeUndefined();
  });
});
