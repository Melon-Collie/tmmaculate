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
export const ScoringRulesSchema = z.partialRecord(statKey, z.number().multipleOf(0.01));
export type ScoringRules = z.infer<typeof ScoringRulesSchema>;

export const DEFAULT_NBA_RULES: ScoringRules = {
  points: 1,
  rebounds: 1.2,
  assists: 1.5,
  steals: 3,
  blocks: 3,
  turnovers: -1,
};

/**
 * Fantasy points for a stat line under the given rules.
 *
 * Sums in integer hundredths so that results never pick up binary
 * floating-point error (1.2 * 3 is 3.5999999999999996 in plain JS).
 */
export function scoreStatLine(stats: StatLine, rules: ScoringRules): number {
  let hundredths = 0;
  for (const key of NBA_STAT_KEYS) {
    const count = stats[key] ?? 0;
    const weight = rules[key] ?? 0;
    hundredths += count * Math.round(weight * 100);
  }
  return hundredths / 100;
}
