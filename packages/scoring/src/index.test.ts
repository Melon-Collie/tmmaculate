import { describe, expect, it } from "vitest";
import {
  type Bonus,
  BonusSchema,
  bonusesEarned,
  DEFAULT_NBA_RULES,
  earnsBonus,
  type ScoringRules,
  ScoringRulesSchema,
  StatLineSchema,
  scoreStatLine,
  scoreTotals,
  statValue,
} from "./index.ts";

const weights = (w: ScoringRules["weights"]): ScoringRules => ({ weights: w, bonuses: [] });

const BIG_FIVE = ["points", "rebounds", "assists", "steals", "blocks"] as const;
const anyOf = (name: string, points: number, required: number, atLeast: number): Bonus => ({
  name,
  points,
  required,
  conditions: BIG_FIVE.map((stat) => ({ stat, atLeast })),
});
const doubleDouble = anyOf("Double-double", 2, 2, 10);
const tripleDouble = anyOf("Triple-double", 3, 3, 10);
const fiveByFive = anyOf("5x5", 10, 5, 5);
const fortyPoints: Bonus = {
  name: "40-point game",
  points: 2.5,
  required: 1,
  conditions: [{ stat: "points", atLeast: 40 }],
};

describe("scoreStatLine", () => {
  it("sums each category times its weight", () => {
    const stats = { points: 30, rebounds: 10, assists: 5, steals: 2, blocks: 1, turnovers: 4 };
    // 30 + 12 + 7.5 + 6 + 3 - 4
    expect(scoreStatLine(stats, DEFAULT_NBA_RULES)).toBe(54.5);
  });

  it("does not accumulate floating-point error", () => {
    expect(1.2 * 3).not.toBe(3.6);
    expect(scoreStatLine({ rebounds: 3 }, weights({ rebounds: 1.2 }))).toBe(3.6);
    expect(scoreStatLine({ points: 3 }, weights({ points: 0.1 }))).toBe(0.3);
  });

  it("ignores categories that have no rule and rules that have no stat", () => {
    expect(
      scoreStatLine({ points: 10, fieldGoalsAttempted: 20 }, weights({ points: 1, blocks: 3 })),
    ).toBe(10);
  });

  it("scores an empty stat line as zero", () => {
    expect(scoreStatLine({}, DEFAULT_NBA_RULES)).toBe(0);
    expect(scoreStatLine({}, { weights: {}, bonuses: [doubleDouble, fiveByFive] })).toBe(0);
  });

  it("adds every bonus the game earns", () => {
    const rules: ScoringRules = {
      weights: { points: 1 },
      bonuses: [doubleDouble, tripleDouble, fortyPoints],
    };
    // A 41-point triple-double is also a double-double: 41 + 2 + 3 + 2.5.
    expect(scoreStatLine({ points: 41, rebounds: 11, assists: 10 }, rules)).toBe(48.5);
    // Two of three reach 10: the double-double only.
    expect(scoreStatLine({ points: 20, rebounds: 9, assists: 10 }, rules)).toBe(22);
    expect(scoreStatLine({ points: 39, rebounds: 9, assists: 9 }, rules)).toBe(39);
  });

  it("can take points away with a negative bonus", () => {
    const sloppy: Bonus = {
      name: "Sloppy",
      points: -2,
      required: 1,
      conditions: [{ stat: "turnovers", atLeast: 6 }],
    };
    expect(
      scoreStatLine({ points: 10, turnovers: 6 }, { weights: { points: 1 }, bonuses: [sloppy] }),
    ).toBe(8);
  });
});

describe("earnsBonus", () => {
  it("needs the threshold reached, not approached", () => {
    expect(earnsBonus({ points: 40 }, fortyPoints)).toBe(true);
    expect(earnsBonus({ points: 39 }, fortyPoints)).toBe(false);
  });

  it("counts any of the conditions toward the number required", () => {
    expect(earnsBonus({ steals: 10, blocks: 10 }, doubleDouble)).toBe(true);
    expect(earnsBonus({ points: 30, rebounds: 9 }, doubleDouble)).toBe(false);
  });

  it("handles a 5x5, which needs all five", () => {
    const line = { points: 12, rebounds: 7, assists: 5, steals: 5, blocks: 5 };
    expect(earnsBonus(line, fiveByFive)).toBe(true);
    expect(earnsBonus({ ...line, blocks: 4 }, fiveByFive)).toBe(false);
  });

  it("handles conditions with different thresholds", () => {
    const twentyTen: Bonus = {
      name: "20 and 10",
      points: 1,
      required: 2,
      conditions: [
        { stat: "points", atLeast: 20 },
        { stat: "rebounds", atLeast: 10 },
      ],
    };
    expect(earnsBonus({ points: 20, rebounds: 10 }, twentyTen)).toBe(true);
    expect(earnsBonus({ points: 10, rebounds: 20 }, twentyTen)).toBe(false);
  });

  it("lists what a game earned, in the league's order", () => {
    const rules: ScoringRules = { weights: {}, bonuses: [fortyPoints, doubleDouble, tripleDouble] };
    const earned = bonusesEarned({ points: 12, rebounds: 14, assists: 3 }, rules);
    expect(earned.map((bonus) => bonus.name)).toEqual(["Double-double"]);
  });
});

describe("free throws missed", () => {
  it("is what was attempted less what was made, and can be scored", () => {
    const line = { points: 20, freeThrowsMade: 6, freeThrowsAttempted: 9 };
    expect(statValue(line, "freeThrowsMissed")).toBe(3);
    expect(statValue({ points: 20 }, "freeThrowsMissed")).toBe(0);
    expect(statValue(line, "points")).toBe(20);
    expect(
      scoreStatLine(line, { weights: { points: 1, freeThrowsMissed: -0.5 }, bonuses: [] }),
    ).toBe(18.5);
  });

  it("is not a stat a data source may send", () => {
    expect(StatLineSchema.safeParse({ freeThrowsMissed: 2 }).success).toBe(false);
  });
});

describe("a bonus for staying under a mark", () => {
  const careful: Bonus = {
    name: "Careful",
    points: 2,
    required: 1,
    conditions: [{ stat: "turnovers", atMost: 1 }],
  };
  const perfect: Bonus = {
    name: "Perfect at the line",
    points: 1,
    required: 2,
    conditions: [
      { stat: "freeThrowsAttempted", atLeast: 5 },
      { stat: "freeThrowsMissed", atMost: 0 },
    ],
  };

  it("is earned at the mark and below it, and not above", () => {
    expect(earnsBonus({ points: 10 }, careful)).toBe(true);
    expect(earnsBonus({ points: 10, turnovers: 1 }, careful)).toBe(true);
    expect(earnsBonus({ points: 10, turnovers: 2 }, careful)).toBe(false);
  });

  it("can be asked for together with reaching another", () => {
    expect(earnsBonus({ freeThrowsMade: 5, freeThrowsAttempted: 5 }, perfect)).toBe(true);
    expect(earnsBonus({ freeThrowsMade: 7, freeThrowsAttempted: 8 }, perfect)).toBe(false);
    // Nobody is perfect at the line for not having gone to it.
    expect(earnsBonus({ freeThrowsMade: 4, freeThrowsAttempted: 4 }, perfect)).toBe(false);
    expect(earnsBonus({ points: 30 }, perfect)).toBe(false);
  });

  it("is accepted with none allowed, and refused when it makes no sense", () => {
    expect(BonusSchema.parse(perfect)).toEqual(perfect);
    const withCondition = (condition: unknown) =>
      BonusSchema.safeParse({ ...careful, conditions: [condition] }).success;
    expect(withCondition({ stat: "turnovers", atMost: 0 })).toBe(true);
    expect(withCondition({ stat: "turnovers", atMost: -1 })).toBe(false);
    expect(withCondition({ stat: "turnovers", atMost: 1.5 })).toBe(false);
    expect(withCondition({ stat: "turnovers", atLeast: 1, atMost: 3 })).toBe(false);
    expect(withCondition({ stat: "turnovers" })).toBe(false);
    expect(withCondition({ stat: "technicalFouls", atMost: 0 })).toBe(false);
  });
});

describe("scoreTotals", () => {
  it("scores derived categories from the sums, the same as game by game", () => {
    const rules: ScoringRules = {
      weights: { points: 1, freeThrowsMade: 0.5, freeThrowsMissed: -1 },
      bonuses: [],
    };
    const games = [
      { points: 20, freeThrowsMade: 6, freeThrowsAttempted: 9 },
      { points: 11, freeThrowsMade: 0, freeThrowsAttempted: 2 },
      { points: 8 },
    ];
    const byGame = games.reduce((sum, game) => sum + scoreStatLine(game, rules), 0);
    const totals = { points: 39, freeThrowsMade: 6, freeThrowsAttempted: 11 };
    expect(scoreTotals(totals, [], rules)).toBe(37);
    expect(byGame).toBe(37);
  });

  it("scores a season from summed stats and how often each bonus was earned", () => {
    const rules: ScoringRules = {
      weights: { points: 1, rebounds: 1.2 },
      bonuses: [doubleDouble, fortyPoints],
    };
    const games = [
      { points: 42, rebounds: 12 },
      { points: 18, rebounds: 10 },
      { points: 9, rebounds: 3 },
    ];
    const byGame = games.reduce((sum, game) => sum + scoreStatLine(game, rules), 0);
    // 69 + 30 + 2 double-doubles at 2 + one 40-point game at 2.5
    expect(scoreTotals({ points: 69, rebounds: 25 }, [2, 1], rules)).toBe(105.5);
    expect(byGame).toBeCloseTo(105.5, 10);
  });
});

describe("schemas", () => {
  it("accepts the default rules", () => {
    expect(ScoringRulesSchema.parse(DEFAULT_NBA_RULES)).toEqual(DEFAULT_NBA_RULES);
  });

  it("rejects weights finer than two decimal places", () => {
    expect(ScoringRulesSchema.safeParse(weights({ points: 0.125 })).success).toBe(false);
  });

  it("rejects unknown categories and fractional or negative counts", () => {
    expect(StatLineSchema.safeParse({ dunks: 2 }).success).toBe(false);
    expect(StatLineSchema.safeParse({ points: 1.5 }).success).toBe(false);
    expect(StatLineSchema.safeParse({ points: -1 }).success).toBe(false);
  });

  it("accepts the usual bonuses and tidies names", () => {
    for (const bonus of [doubleDouble, tripleDouble, fiveByFive, fortyPoints]) {
      expect(BonusSchema.parse(bonus)).toEqual(bonus);
    }
    expect(BonusSchema.parse({ ...fortyPoints, name: "  Forty  " }).name).toBe("Forty");
  });

  it("rejects bonuses that could never or always apply, or make no sense", () => {
    const bad = (change: Partial<Bonus>) =>
      BonusSchema.safeParse({ ...doubleDouble, ...change }).success;
    expect(bad({ required: 6 })).toBe(false);
    expect(bad({ required: 0 })).toBe(false);
    expect(bad({ conditions: [] })).toBe(false);
    expect(bad({ name: " " })).toBe(false);
    expect(bad({ points: 1.005 })).toBe(false);
    expect(bad({ conditions: [{ stat: "points", atLeast: 0 }], required: 1 })).toBe(false);
    expect(bad({ conditions: [{ stat: "points", atLeast: 2.5 }], required: 1 })).toBe(false);
    expect(
      bad({
        conditions: [
          { stat: "points", atLeast: 10 },
          { stat: "points", atLeast: 20 },
        ],
      }),
    ).toBe(false);
  });

  it("rejects two bonuses with the same name, whatever the case", () => {
    const twice = {
      weights: {},
      bonuses: [doubleDouble, { ...tripleDouble, name: "double-DOUBLE" }],
    };
    expect(ScoringRulesSchema.safeParse(twice).success).toBe(false);
  });
});
