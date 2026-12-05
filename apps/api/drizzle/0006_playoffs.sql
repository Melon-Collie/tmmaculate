CREATE TYPE "public"."matchup_kind" AS ENUM('regular', 'playoff', 'third_place');--> statement-breakpoint
CREATE TABLE "playoff_seeds" (
	"league_id" integer NOT NULL,
	"seed" integer NOT NULL,
	"team_id" integer NOT NULL,
	CONSTRAINT "playoff_seeds_league_id_seed_pk" PRIMARY KEY("league_id","seed"),
	CONSTRAINT "playoff_seeds_team_unique" UNIQUE("team_id")
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"league_id" integer PRIMARY KEY NOT NULL,
	"first_week" date NOT NULL,
	"weeks" integer NOT NULL,
	"playoff_teams" integer DEFAULT 0 NOT NULL,
	"reseed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "matchups" ADD COLUMN "kind" "matchup_kind" DEFAULT 'regular' NOT NULL;--> statement-breakpoint
ALTER TABLE "matchups" ADD COLUMN "round" integer;--> statement-breakpoint
ALTER TABLE "matchups" ADD COLUMN "home_seed" integer;--> statement-breakpoint
ALTER TABLE "matchups" ADD COLUMN "away_seed" integer;--> statement-breakpoint
ALTER TABLE "playoff_seeds" ADD CONSTRAINT "playoff_seeds_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playoff_seeds" ADD CONSTRAINT "playoff_seeds_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Leagues whose matchups were made before schedules had a row of their own.
INSERT INTO "schedules" ("league_id", "first_week", "weeks")
SELECT "league_id", min("week"), count(DISTINCT "week") FROM "matchups" GROUP BY "league_id";
