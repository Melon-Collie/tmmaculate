CREATE TYPE "public"."roster_move_kind" AS ENUM('add', 'drop');--> statement-breakpoint
CREATE TABLE "roster_moves" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "roster_moves_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"league_id" integer NOT NULL,
	"team_id" integer,
	"team_name" text NOT NULL,
	"player_id" integer NOT NULL,
	"kind" "roster_move_kind" NOT NULL,
	"actor_id" text NOT NULL,
	"by_commissioner" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roster_players" (
	"league_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roster_players_league_id_player_id_pk" PRIMARY KEY("league_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "roster_size" integer DEFAULT 13 NOT NULL;--> statement-breakpoint
ALTER TABLE "fantasy_teams" ADD CONSTRAINT "fantasy_teams_id_league_unique" UNIQUE("id","league_id");--> statement-breakpoint
ALTER TABLE "roster_moves" ADD CONSTRAINT "roster_moves_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_moves" ADD CONSTRAINT "roster_moves_team_id_fantasy_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."fantasy_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_moves" ADD CONSTRAINT "roster_moves_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_moves" ADD CONSTRAINT "roster_moves_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_players" ADD CONSTRAINT "roster_players_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_players" ADD CONSTRAINT "roster_players_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_players" ADD CONSTRAINT "roster_players_team_fk" FOREIGN KEY ("team_id","league_id") REFERENCES "public"."fantasy_teams"("id","league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "roster_moves_league_id_id_index" ON "roster_moves" USING btree ("league_id","id");--> statement-breakpoint
CREATE INDEX "roster_players_team_id_index" ON "roster_players" USING btree ("team_id");
