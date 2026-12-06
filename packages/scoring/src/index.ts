import { z } from "zod";

/**
 * Box-score categories a data source counts and we store. NBA only for now;
 * other sports get their own category lists.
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

/** Categories worked out from the stored ones. They are never stored themselves. */
export const NBA_DERIVED_KEYS = ["freeThrowsMissed"] as const;
export type NbaDerivedKey = (typeof NBA_DERIVED_KEYS)[number];

/** Every category a rule can award points for: the stored ones, then the derived. */
export const NBA_SCORING_KEYS = [...NBA_STAT_KEYS, ...NBA_DERIVED_KEYS] as const;
export type NbaScoringKey = (typeof NBA_SCORING_KEYS)[number];

const statKey = z.enum(NBA_STAT_KEYS);
const scoringKey = z.enum(NBA_SCORING_KEYS);

/** One player's counting stats for one game. Missing categories count as 0. */
export const StatLineSchema = z.partialRecord(statKey, z.number().int().nonnegative());
export type StatLine = z.infer<typeof StatLineSchema>;

/**
 * How each derived category comes from the stored ones: what is added and
 * what is taken away. Nothing else may go into one, so that a derived
 * category of summed stats is the sum of it over the games (`scoreTotals`
 * relies on that), and so that SQL can repeat it.
 */
export const NBA_DERIVED_FROM: Record<NbaDerivedKey, { plus: NbaStatKey; minus: NbaStatKey }> = {
  freeThrowsMissed: { plus: "freeThrowsAttempted", minus: "freeThrowsMade" },
};

const isDerived = (key: NbaScoringKey): key is NbaDerivedKey =>
  (NBA_DERIVED_KEYS as readonly string[]).includes(key);

/** How many of a category a stat line has, stored or derived. */
export function statValue(stats: StatLine, key: NbaScoringKey): number {
  if (!isDerived(key)) return stats[key] ?? 0;
  const { plus, minus } = NBA_DERIVED_FROM[key];
  return (stats[plus] ?? 0) - (stats[minus] ?? 0);
}

/**
 * Fantasy points awarded per unit of each category. Weights are limited to two
 * decimal places so totals can be computed exactly in integer hundredths.
 */
export const StatWeightsSchema = z.partialRecord(scoringKey, z.number().multipleOf(0.01));
export type StatWeights = z.infer<typeof StatWeightsSchema>;

export const MAX_BONUSES = 20;
export const MAX_BONUS_CONDITIONS = 10;
export const MAX_BONUS_NAME_LENGTH = 40;

/**
 * One test a game can pass: at least this many of a stat, or at most this
 * many. "No missed free throws" is at most 0 and "fewer than 2 turnovers" is
 * at most 1.
 */
export const BonusConditionSchema = z.union([
  z.strictObject({ stat: scoringKey, atLeast: z.number().int().min(1).max(999) }),
  z.strictObject({ stat: scoringKey, atMost: z.number().int().min(0).max(999) }),
]);
export type BonusCondition = z.infer<typeof BonusConditionSchema>;

/** Whether a count of a condition's stat passes it. */
export function passes(value: number, condition: BonusCondition): boolean {
  return "atMost" in condition ? value <= condition.atMost : value >= condition.atLeast;
}

/**
 * Extra fantasy points for a game that passes enough of the bonus's tests.
 *
 * `required` is how many of `conditions` the game must pass. A 40-point game
 * is one condition; a double-double is 10 or more in any 2 of five stats; a
 * 5x5 is 5 or more in all 5 of them.
 *
 * Anyone who played passes an "at most" test by doing nothing, so one worth
 * having is paired with a test that takes some doing: 5 or more free throws
 * attempted and none missed. A player who did not play has no game to score;
 * callers keep his line away from here.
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

/** Whether the stat line of a game he played in earns the bonus. */
export function earnsBonus(stats: StatLine, bonus: Bonus): boolean {
  let passed = 0;
  for (const condition of bonus.conditions) {
    if (passes(statValue(stats, condition.stat), condition)) passed += 1;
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
  for (const key of NBA_SCORING_KEYS) {
    sum += statValue(totals, key) * hundredths(rules.weights[key] ?? 0);
  }
  rules.bonuses.forEach((bonus, index) => {
    sum += (timesEarned[index] ?? 0) * hundredths(bonus.points);
  });
  return sum / 100;
}

/**
 * Fantasy points for the stat line of a game he played in: its weighted stats
 * plus every bonus it earns.
 */
export function scoreStatLine(stats: StatLine, rules: ScoringRules): number {
  return scoreTotals(
    stats,
    rules.bonuses.map((bonus) => (earnsBonus(stats, bonus) ? 1 : 0)),
    rules,
  );
}
