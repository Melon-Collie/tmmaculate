CREATE TYPE "public"."draft_order" AS ENUM('snake', 'linear');--> statement-breakpoint
CREATE TYPE "public"."draft_status" AS ENUM('setup', 'active', 'paused', 'done');--> statement-breakpoint
CREATE TABLE "draft_picks" (
	"league_id" integer NOT NULL,
	"pick" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"actor_id" text,
	"by_commissioner" boolean DEFAULT false NOT NULL,
	"picked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "draft_picks_league_id_pick_pk" PRIMARY KEY("league_id","pick"),
	CONSTRAINT "draft_picks_player_unique" UNIQUE("league_id","player_id")
);
--> statement-breakpoint
CREATE TABLE "draft_queue" (
	"league_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"rank" integer NOT NULL,
	CONSTRAINT "draft_queue_team_id_player_id_pk" PRIMARY KEY("team_id","player_id")
);
--> statement-breakpoint
CREATE TABLE "draft_teams" (
	"league_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"position" integer NOT NULL,
	"autopick" boolean DEFAULT false NOT NULL,
	CONSTRAINT "draft_teams_league_id_team_id_pk" PRIMARY KEY("league_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"league_id" integer PRIMARY KEY NOT NULL,
	"status" "draft_status" DEFAULT 'setup' NOT NULL,
	"order" "draft_order" DEFAULT 'snake' NOT NULL,
	"rounds" integer NOT NULL,
	"pick_seconds" integer NOT NULL,
	"deadline" timestamp with time zone,
	"paused_seconds_left" integer,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_league_id_drafts_league_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."drafts"("league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_picks" ADD CONSTRAINT "draft_picks_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_queue" ADD CONSTRAINT "draft_queue_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_queue" ADD CONSTRAINT "draft_queue_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_teams" ADD CONSTRAINT "draft_teams_league_id_drafts_league_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."drafts"("league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_teams" ADD CONSTRAINT "draft_teams_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;