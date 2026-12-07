ALTER TYPE "public"."feed_kind" ADD VALUE 'wrap_up';--> statement-breakpoint
CREATE TABLE "team_weeks" (
	"league_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"week" date NOT NULL,
	"possible" integer NOT NULL,
	"missed_player_id" integer,
	"missed_points" integer,
	"missed_locked" integer,
	CONSTRAINT "team_weeks_team_id_week_pk" PRIMARY KEY("team_id","week")
);
--> statement-breakpoint
ALTER TABLE "feed_items" ADD COLUMN "week" date;--> statement-breakpoint
ALTER TABLE "team_weeks" ADD CONSTRAINT "team_weeks_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_weeks" ADD CONSTRAINT "team_weeks_missed_player_id_players_id_fk" FOREIGN KEY ("missed_player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_weeks" ADD CONSTRAINT "team_weeks_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_weeks_league_id_week_index" ON "team_weeks" USING btree ("league_id","week");--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_week_unique" UNIQUE("league_id","week");