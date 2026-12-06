CREATE TABLE "league_player_positions" (
	"league_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"label" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "league_player_positions_league_id_player_id_pk" PRIMARY KEY("league_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "league_player_positions" ADD CONSTRAINT "league_player_positions_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_player_positions" ADD CONSTRAINT "league_player_positions_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;