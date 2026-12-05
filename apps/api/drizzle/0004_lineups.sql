CREATE TYPE "public"."lineup_slot" AS ENUM('G', 'F', 'C', 'UTIL');--> statement-breakpoint
CREATE TABLE "league_weeks" (
	"league_id" integer NOT NULL,
	"week" date NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_weeks_league_id_week_pk" PRIMARY KEY("league_id","week")
);
--> statement-breakpoint
CREATE TABLE "lineup_locks" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lineup_locks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"league_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"week" date NOT NULL,
	"slot" "lineup_slot" NOT NULL,
	"player_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"actor_id" text,
	"by_commissioner" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lineup_locks_team_week_player_unique" UNIQUE("team_id","week","player_id")
);
--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "lineup_slots" jsonb DEFAULT '{"G":2,"F":2,"C":1,"UTIL":2}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "league_weeks" ADD CONSTRAINT "league_weeks_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_locks" ADD CONSTRAINT "lineup_locks_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_locks" ADD CONSTRAINT "lineup_locks_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_locks" ADD CONSTRAINT "lineup_locks_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_locks" ADD CONSTRAINT "lineup_locks_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_locks" ADD CONSTRAINT "lineup_locks_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lineup_locks_league_id_week_index" ON "lineup_locks" USING btree ("league_id","week");