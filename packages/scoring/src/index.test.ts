import { describe, expect, it } from "vitest";
import { DEFAULT_NBA_RULES, ScoringRulesSchema, StatLineSchema, scoreStatLine } from "./index.ts";

describe("scoreStatLine", () => {
  it("sums each category times its weight", () => {
    const stats = { points: 30, rebounds: 10, assists: 5, steals: 2, blocks: 1, turnovers: 4 };
    // 30 + 12 + 7.5 + 6 + 3 - 4
    expect(scoreStatLine(stats, DEFAULT_NBA_RULES)).toBe(54.5);
  });

  it("does not accumulate floating-point error", () => {
    expect(1.2 * 3).not.toBe(3.6);
    expect(scoreStatLine({ rebounds: 3 }, { rebounds: 1.2 })).toBe(3.6);
    expect(scoreStatLine({ points: 3 }, { points: 0.1 })).toBe(0.3);
  });

  it("ignores categories that have no rule and rules that have no stat", () => {
    expect(scoreStatLine({ points: 10, fieldGoalsAttempted: 20 }, { points: 1, blocks: 3 })).toBe(
      10,
    );
  });

  it("scores an empty stat line as zero", () => {
    expect(scoreStatLine({}, DEFAULT_NBA_RULES)).toBe(0);
  });
});

describe("schemas", () => {
  it("accepts the default rules", () => {
    expect(ScoringRulesSchema.parse(DEFAULT_NBA_RULES)).toEqual(DEFAULT_NBA_RULES);
  });

  it("rejects weights finer than two decimal places", () => {
    expect(ScoringRulesSchema.safeParse({ points: 0.125 }).success).toBe(false);
  });

  it("rejects unknown categories and fractional or negative counts", () => {
    expect(StatLineSchema.safeParse({ dunks: 2 }).success).toBe(false);
    expect(StatLineSchema.safeParse({ points: 1.5 }).success).toBe(false);
    expect(StatLineSchema.safeParse({ points: -1 }).success).toBe(false);
  });
});
