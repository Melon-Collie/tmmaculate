CREATE TYPE "public"."game_stage" AS ENUM('preseason', 'regular', 'cup_final', 'play_in', 'playoffs');--> statement-breakpoint
CREATE TYPE "public"."game_status" AS ENUM('scheduled', 'live', 'final', 'postponed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."injury_status" AS ENUM('out', 'doubtful', 'questionable', 'probable', 'day_to_day', 'suspended', 'other');--> statement-breakpoint
CREATE TABLE "game_external_ids" (
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"game_id" integer NOT NULL,
	CONSTRAINT "game_external_ids_provider_external_id_pk" PRIMARY KEY("provider","external_id"),
	CONSTRAINT "game_external_ids_provider_game_unique" UNIQUE("provider","game_id")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "games_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"season" integer NOT NULL,
	"stage" "game_stage" NOT NULL,
	"game_day" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"status" "game_status" NOT NULL,
	"home_team_id" integer NOT NULL,
	"away_team_id" integer NOT NULL,
	"home_score" integer,
	"away_score" integer,
	"period" integer,
	"clock" text,
	"box_score_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"name" text PRIMARY KEY NOT NULL,
	"last_success_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "player_external_ids" (
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"player_id" integer NOT NULL,
	CONSTRAINT "player_external_ids_provider_external_id_pk" PRIMARY KEY("provider","external_id"),
	CONSTRAINT "player_external_ids_provider_player_unique" UNIQUE("provider","player_id")
);
--> statement-breakpoint
CREATE TABLE "player_game_stats" (
	"game_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"starter" boolean NOT NULL,
	"did_not_play" boolean NOT NULL,
	"minutes" integer,
	"stats" jsonb NOT NULL,
	"is_final" boolean NOT NULL,
	"source_provider" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_game_stats_game_id_player_id_pk" PRIMARY KEY("game_id","player_id")
);
--> statement-breakpoint
CREATE TABLE "player_injuries" (
	"player_id" integer PRIMARY KEY NOT NULL,
	"status" "injury_status" NOT NULL,
	"raw_status" text NOT NULL,
	"comment" text,
	"expected_return" date,
	"reported_at" timestamp with time zone,
	"source_provider" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "players_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"full_name" text NOT NULL,
	"team_id" integer,
	"position" text,
	"jersey" text,
	"birth_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "season_schedules" (
	"provider" text NOT NULL,
	"season" integer NOT NULL,
	"loaded_through" date NOT NULL,
	CONSTRAINT "season_schedules_provider_season_pk" PRIMARY KEY("provider","season")
);
--> statement-breakpoint
CREATE TABLE "stat_corrections" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stat_corrections_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"game_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"previous" jsonb NOT NULL,
	"current" jsonb NOT NULL,
	"source_provider" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_external_ids" (
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"team_id" integer NOT NULL,
	CONSTRAINT "team_external_ids_provider_external_id_pk" PRIMARY KEY("provider","external_id"),
	CONSTRAINT "team_external_ids_provider_team_unique" UNIQUE("provider","team_id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "teams_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"abbreviation" text NOT NULL,
	"location" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "game_external_ids" ADD CONSTRAINT "game_external_ids_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_home_team_id_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_away_team_id_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_external_ids" ADD CONSTRAINT "player_external_ids_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game_stats" ADD CONSTRAINT "player_game_stats_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game_stats" ADD CONSTRAINT "player_game_stats_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game_stats" ADD CONSTRAINT "player_game_stats_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_injuries" ADD CONSTRAINT "player_injuries_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stat_corrections" ADD CONSTRAINT "stat_corrections_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stat_corrections" ADD CONSTRAINT "stat_corrections_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_external_ids" ADD CONSTRAINT "team_external_ids_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_game_day_index" ON "games" USING btree ("game_day");--> statement-breakpoint
CREATE INDEX "games_season_stage_index" ON "games" USING btree ("season","stage");--> statement-breakpoint
CREATE INDEX "player_game_stats_player_id_index" ON "player_game_stats" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "players_team_id_index" ON "players" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "stat_corrections_game_id_index" ON "stat_corrections" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "stat_corrections_player_id_index" ON "stat_corrections" USING btree ("player_id");