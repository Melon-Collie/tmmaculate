ALTER TABLE "fantasy_teams" ADD COLUMN "handover_code" text;--> statement-breakpoint
ALTER TABLE "fantasy_teams" ADD CONSTRAINT "fantasy_teams_handoverCode_unique" UNIQUE("handover_code");