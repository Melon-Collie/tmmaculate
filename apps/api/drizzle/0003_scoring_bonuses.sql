-- Scoring rules used to be only the points per stat. They are now an object
-- holding those as "weights" next to the league's list of bonuses.
UPDATE "leagues"
SET "scoring_rules" = jsonb_build_object('weights', "scoring_rules", 'bonuses', '[]'::jsonb)
WHERE NOT ("scoring_rules" ? 'weights');
