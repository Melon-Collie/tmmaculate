CREATE TYPE "public"."claim_status" AS ENUM('pending', 'won', 'lost', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."free_agent_rule" AS ENUM('open', 'claims');--> statement-breakpoint
CREATE TYPE "public"."waiver_type" AS ENUM('none', 'rolling', 'faab');--> statement-breakpoint
ALTER TYPE "public"."roster_move_kind" ADD VALUE 'claim';--> statement-breakpoint
CREATE TABLE "waiver_claims" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "waiver_claims_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"league_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"drop_player_id" integer,
	"bid" integer DEFAULT 0 NOT NULL,
	"rank" integer NOT NULL,
	"status" "claim_status" DEFAULT 'pending' NOT NULL,
	"reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "waiver_players" (
	"league_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"clears_at" timestamp with time zone NOT NULL,
	CONSTRAINT "waiver_players_league_id_player_id_pk" PRIMARY KEY("league_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "fantasy_teams" ADD COLUMN "waiver_priority" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fantasy_teams" ADD COLUMN "faab_spent" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "waivers" "waiver_type" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "free_agents" "free_agent_rule" DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "waiver_days" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "faab_budget" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "roster_moves" ADD COLUMN "bid" integer;--> statement-breakpoint
ALTER TABLE "waiver_claims" ADD CONSTRAINT "waiver_claims_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claims" ADD CONSTRAINT "waiver_claims_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claims" ADD CONSTRAINT "waiver_claims_drop_player_id_players_id_fk" FOREIGN KEY ("drop_player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claims" ADD CONSTRAINT "waiver_claims_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_claims" ADD CONSTRAINT "waiver_claims_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_players" ADD CONSTRAINT "waiver_players_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver_players" ADD CONSTRAINT "waiver_players_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "waiver_claims_league_id_status_index" ON "waiver_claims" USING btree ("league_id","status");--> statement-breakpoint
CREATE INDEX "waiver_claims_team_id_status_index" ON "waiver_claims" USING btree ("team_id","status");