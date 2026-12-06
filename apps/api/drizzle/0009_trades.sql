CREATE TYPE "public"."trade_item_kind" AS ENUM('player', 'pick', 'drop');--> statement-breakpoint
CREATE TYPE "public"."trade_review" AS ENUM('none', 'commissioner', 'league');--> statement-breakpoint
CREATE TYPE "public"."trade_status" AS ENUM('proposed', 'accepted', 'completed', 'declined', 'withdrawn', 'rejected', 'vetoed', 'void');--> statement-breakpoint
ALTER TYPE "public"."roster_move_kind" ADD VALUE 'trade';--> statement-breakpoint
CREATE TABLE "draft_pick_owners" (
	"league_id" integer NOT NULL,
	"season" integer NOT NULL,
	"round" integer NOT NULL,
	"original_team_id" integer NOT NULL,
	"owner_team_id" integer NOT NULL,
	CONSTRAINT "draft_pick_owners_league_id_season_round_original_team_id_pk" PRIMARY KEY("league_id","season","round","original_team_id")
);
--> statement-breakpoint
CREATE TABLE "trade_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "trade_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"trade_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"kind" "trade_item_kind" NOT NULL,
	"player_id" integer,
	"season" integer,
	"round" integer,
	"original_team_id" integer
);
--> statement-breakpoint
CREATE TABLE "trade_vetoes" (
	"trade_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_vetoes_trade_id_team_id_pk" PRIMARY KEY("trade_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "trades_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"league_id" integer NOT NULL,
	"from_team_id" integer NOT NULL,
	"to_team_id" integer NOT NULL,
	"status" "trade_status" DEFAULT 'proposed' NOT NULL,
	"review" "trade_review",
	"proposed_by" text NOT NULL,
	"accepted_by" text,
	"accepted_at" timestamp with time zone,
	"review_ends_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "trade_review" "trade_review" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "trade_review_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "roster_moves" ADD COLUMN "from_team_name" text;--> statement-breakpoint
ALTER TABLE "draft_pick_owners" ADD CONSTRAINT "draft_pick_owners_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_pick_owners" ADD CONSTRAINT "draft_pick_owners_original_fk" FOREIGN KEY ("original_team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_pick_owners" ADD CONSTRAINT "draft_pick_owners_owner_fk" FOREIGN KEY ("owner_team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_team_id_fantasy_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."fantasy_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_original_team_id_fantasy_teams_id_fk" FOREIGN KEY ("original_team_id") REFERENCES "public"."fantasy_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_vetoes" ADD CONSTRAINT "trade_vetoes_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_vetoes" ADD CONSTRAINT "trade_vetoes_team_id_fantasy_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."fantasy_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_from_team_fk" FOREIGN KEY ("from_team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_to_team_fk" FOREIGN KEY ("to_team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_items_trade_id_index" ON "trade_items" USING btree ("trade_id");--> statement-breakpoint
CREATE INDEX "trades_league_id_status_index" ON "trades" USING btree ("league_id","status");