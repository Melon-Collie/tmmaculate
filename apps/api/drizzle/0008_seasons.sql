ALTER TABLE "fantasy_teams" ADD COLUMN "previous_team_id" integer;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "season" integer;--> statement-breakpoint
-- A league made from July on belongs to the season that ends the next June.
UPDATE "leagues" SET "season" = extract(year from ("created_at" AT TIME ZONE 'America/New_York') + interval '6 months')::int;--> statement-breakpoint
ALTER TABLE "leagues" ALTER COLUMN "season" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "previous_league_id" integer;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "keepers" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "roster_players" ADD COLUMN "keeper" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "fantasy_teams" ADD CONSTRAINT "fantasy_teams_previous_team_id_fantasy_teams_id_fk" FOREIGN KEY ("previous_team_id") REFERENCES "public"."fantasy_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_previous_league_id_leagues_id_fk" FOREIGN KEY ("previous_league_id") REFERENCES "public"."leagues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_previousLeagueId_unique" UNIQUE("previous_league_id");