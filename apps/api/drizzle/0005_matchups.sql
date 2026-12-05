CREATE TABLE "matchups" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "matchups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"league_id" integer NOT NULL,
	"week" date NOT NULL,
	"home_team_id" integer NOT NULL,
	"away_team_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matchups_league_week_home_unique" UNIQUE("league_id","week","home_team_id"),
	CONSTRAINT "matchups_league_week_away_unique" UNIQUE("league_id","week","away_team_id")
);
--> statement-breakpoint
ALTER TABLE "lineup_locks" ADD COLUMN "points" integer;--> statement-breakpoint
ALTER TABLE "matchups" ADD CONSTRAINT "matchups_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchups" ADD CONSTRAINT "matchups_home_team_fk" FOREIGN KEY ("home_team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchups" ADD CONSTRAINT "matchups_away_team_fk" FOREIGN KEY ("away_team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Weeks that closed before scores were frozen close again on the league's
-- next request, which writes their points down.
DELETE FROM "league_weeks";
