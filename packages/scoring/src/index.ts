import { z } from "zod";

/**
 * Box-score categories a rule can award points for. NBA only for now; other
 * sports get their own category lists.
 */
export const NBA_STAT_KEYS = [
  "points",
  "rebounds",
  "offensiveRebounds",
  "defensiveRebounds",
  "assists",
  "steals",
  "blocks",
  "turnovers",
  "personalFouls",
  "threePointersMade",
  "threePointersAttempted",
  "fieldGoalsMade",
  "fieldGoalsAttempted",
  "freeThrowsMade",
  "freeThrowsAttempted",
] as const;

export type NbaStatKey = (typeof NBA_STAT_KEYS)[number];

const statKey = z.enum(NBA_STAT_KEYS);

/** One player's counting stats for one game. Missing categories count as 0. */
export const StatLineSchema = z.partialRecord(statKey, z.number().int().nonnegative());
export type StatLine = z.infer<typeof StatLineSchema>;

/**
 * Fantasy points awarded per unit of each category. Weights are limited to two
 * decimal places so totals can be computed exactly in integer hundredths.
 */
export const StatWeightsSchema = z.partialRecord(statKey, z.number().multipleOf(0.01));
export type StatWeights = z.infer<typeof StatWeightsSchema>;

export const MAX_BONUSES = 20;
export const MAX_BONUS_CONDITIONS = 10;
export const MAX_BONUS_NAME_LENGTH = 40;

/** One test a game can pass: at least this many of a stat. */
export const BonusConditionSchema = z.object({
  stat: statKey,
  atLeast: z.number().int().min(1).max(999),
});
export type BonusCondition = z.infer<typeof BonusConditionSchema>;

/**
 * Extra fantasy points for a game that passes enough of the bonus's tests.
 *
 * `required` is how many of `conditions` the game must pass. A 40-point game
 * is one condition; a double-double is 10 or more in any 2 of five stats; a
 * 5x5 is 5 or more in all 5 of them.
 */
export const BonusSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_BONUS_NAME_LENGTH),
    /** Negative takes points away. Two decimal places, like the weights. */
    points: z.number().multipleOf(0.01).min(-1000).max(1000),
    conditions: z.array(BonusConditionSchema).min(1).max(MAX_BONUS_CONDITIONS),
    required: z.number().int().min(1),
  })
  .refine((bonus) => bonus.required <= bonus.conditions.length, {
    path: ["required"],
    message: "A bonus cannot require more conditions than it has.",
  })
  .refine(
    (bonus) => new Set(bonus.conditions.map((c) => c.stat)).size === bonus.conditions.length,
    { path: ["conditions"], message: "A bonus can test each stat only once." },
  );
export type Bonus = z.infer<typeof BonusSchema>;

/** How a league turns a game's stat line into fantasy points. */
export const ScoringRulesSchema = z.object({
  weights: StatWeightsSchema,
  bonuses: z
    .array(BonusSchema)
    .max(MAX_BONUSES)
    .refine((all) => new Set(all.map((b) => b.name.toLowerCase())).size === all.length, {
      message: "Two bonuses cannot have the same name.",
    }),
});
export type ScoringRules = z.infer<typeof ScoringRulesSchema>;

export const DEFAULT_NBA_RULES: ScoringRules = {
  weights: {
    points: 1,
    rebounds: 1.2,
    assists: 1.5,
    steals: 3,
    blocks: 3,
    turnovers: -1,
  },
  bonuses: [],
};

const hundredths = (points: number) => Math.round(points * 100);

/** Whether a game's stat line earns the bonus. */
export function earnsBonus(stats: StatLine, bonus: Bonus): boolean {
  let passed = 0;
  for (const condition of bonus.conditions) {
    if ((stats[condition.stat] ?? 0) >= condition.atLeast) passed += 1;
  }
  return passed >= bonus.required;
}

/** The bonuses a game's stat line earns. Every one that applies counts. */
export function bonusesEarned(stats: StatLine, rules: ScoringRules): Bonus[] {
  return rules.bonuses.filter((bonus) => earnsBonus(stats, bonus));
}

/**
 * Fantasy points for stats summed over any number of games, given how many of
 * those games earned each bonus (in the order of `rules.bonuses`).
 *
 * Sums in integer hundredths so that results never pick up binary
 * floating-point error (1.2 * 3 is 3.5999999999999996 in plain JS).
 */
export function scoreTotals(
  totals: StatLine,
  timesEarned: readonly number[],
  rules: ScoringRules,
): number {
  let sum = 0;
  for (const key of NBA_STAT_KEYS) {
    sum += (totals[key] ?? 0) * hundredths(rules.weights[key] ?? 0);
  }
  rules.bonuses.forEach((bonus, index) => {
    sum += (timesEarned[index] ?? 0) * hundredths(bonus.points);
  });
  return sum / 100;
}

/** Fantasy points for one game's stat line: its weighted stats plus every bonus it earns. */
export function scoreStatLine(stats: StatLine, rules: ScoringRules): number {
  return scoreTotals(
    stats,
    rules.bonuses.map((bonus) => (earnsBonus(stats, bonus) ? 1 : 0)),
    rules,
  );
}
