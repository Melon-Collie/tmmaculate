CREATE TYPE "public"."feed_kind" AS ENUM('post', 'move', 'trade', 'matchup', 'draft_round');--> statement-breakpoint
CREATE TABLE "feed_comments" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "feed_comments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"item_id" integer NOT NULL,
	"author_id" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feed_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "feed_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"league_id" integer NOT NULL,
	"kind" "feed_kind" NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"author_id" text,
	"body" text,
	"trade_id" integer,
	"matchup_id" integer,
	"draft_id" integer,
	"round" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feed_items_trade_unique" UNIQUE("trade_id"),
	CONSTRAINT "feed_items_matchup_unique" UNIQUE("matchup_id"),
	CONSTRAINT "feed_items_draft_round_unique" UNIQUE("draft_id","round")
);
--> statement-breakpoint
CREATE TABLE "feed_reactions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "feed_reactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"item_id" integer NOT NULL,
	"comment_id" integer,
	"user_id" text NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "roster_moves" ADD COLUMN "feed_item_id" integer;--> statement-breakpoint
ALTER TABLE "feed_comments" ADD CONSTRAINT "feed_comments_item_id_feed_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."feed_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_comments" ADD CONSTRAINT "feed_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_matchup_id_matchups_id_fk" FOREIGN KEY ("matchup_id") REFERENCES "public"."matchups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_items" ADD CONSTRAINT "feed_items_draft_id_drafts_league_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."drafts"("league_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_reactions" ADD CONSTRAINT "feed_reactions_item_id_feed_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."feed_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_reactions" ADD CONSTRAINT "feed_reactions_comment_id_feed_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."feed_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_reactions" ADD CONSTRAINT "feed_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feed_comments_item_id_id_index" ON "feed_comments" USING btree ("item_id","id");--> statement-breakpoint
CREATE INDEX "feed_items_league_id_at_id_index" ON "feed_items" USING btree ("league_id","at","id");--> statement-breakpoint
CREATE INDEX "feed_reactions_item_id_index" ON "feed_reactions" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "feed_reactions_item_unique" ON "feed_reactions" USING btree ("item_id","user_id","emoji") WHERE "feed_reactions"."comment_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "feed_reactions_comment_unique" ON "feed_reactions" USING btree ("comment_id","user_id","emoji");--> statement-breakpoint
ALTER TABLE "roster_moves" ADD CONSTRAINT "roster_moves_feed_item_id_feed_items_id_fk" FOREIGN KEY ("feed_item_id") REFERENCES "public"."feed_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "roster_moves_feed_item_id_index" ON "roster_moves" USING btree ("feed_item_id");--> statement-breakpoint
-- Written by hand from here on: what had already happened goes into the feed.
-- Times are cut to whole milliseconds, which is all the feed's paging can tell apart.
--
-- Every add, drop and claim gets an item, found again through a column that
-- is only here for the length of this migration. A drop made as part of a
-- trade gets none (the trade's own item covers it), and a drop that made
-- room for a claim shares the claim's.
--
-- "kind" is compared as text because a new database runs every migration in
-- one transaction, and Postgres will not use 'claim' as a value of the type
-- in the transaction that added it (0010).
ALTER TABLE "feed_items" ADD COLUMN "move_id" integer;--> statement-breakpoint
INSERT INTO "feed_items" ("league_id", "kind", "at", "move_id")
SELECT m."league_id", 'move', date_trunc('milliseconds', m."created_at"), m."id"
FROM "roster_moves" m
WHERE m."kind"::text IN ('add', 'claim')
	OR (m."kind" = 'drop' AND NOT EXISTS (
		SELECT 1 FROM "trades" t
		WHERE t."league_id" = m."league_id" AND t."status" = 'completed' AND t."closed_at" = m."created_at"
			AND m."team_id" IN (t."from_team_id", t."to_team_id")
	) AND NOT EXISTS (
		SELECT 1 FROM "roster_moves" c
		WHERE c."kind"::text = 'claim' AND c."league_id" = m."league_id" AND c."team_id" = m."team_id"
			AND c."created_at" = m."created_at" AND c."id" = m."id" + 1
	))
ORDER BY m."id";--> statement-breakpoint
UPDATE "roster_moves" m SET "feed_item_id" = f."id" FROM "feed_items" f WHERE f."move_id" = m."id";--> statement-breakpoint
UPDATE "roster_moves" d SET "feed_item_id" = c."feed_item_id"
FROM "roster_moves" c
WHERE d."kind" = 'drop' AND d."feed_item_id" IS NULL AND c."kind"::text = 'claim'
	AND c."league_id" = d."league_id" AND c."team_id" = d."team_id"
	AND c."created_at" = d."created_at" AND c."id" = d."id" + 1;--> statement-breakpoint
ALTER TABLE "feed_items" DROP COLUMN "move_id";--> statement-breakpoint
-- Every trade two teams agreed on, at the moment it ended or, if it has not, was agreed.
INSERT INTO "feed_items" ("league_id", "kind", "at", "trade_id")
SELECT "league_id", 'trade', date_trunc('milliseconds', coalesce("closed_at", "accepted_at")), "id"
FROM "trades" WHERE "accepted_at" IS NOT NULL
ORDER BY "id";--> statement-breakpoint
-- Every matchup of a week that has closed, at noon Eastern on the Monday after it.
INSERT INTO "feed_items" ("league_id", "kind", "at", "matchup_id")
SELECT m."league_id", 'matchup', ((m."week" + 7)::timestamp + time '12:00') AT TIME ZONE 'America/New_York', m."id"
FROM "matchups" m
INNER JOIN "league_weeks" w ON w."league_id" = m."league_id" AND w."week" = m."week"
ORDER BY m."id";--> statement-breakpoint
-- Every round of a draft that has a pick, at its latest pick.
INSERT INTO "feed_items" ("league_id", "kind", "at", "draft_id", "round")
SELECT p."league_id", 'draft_round', date_trunc('milliseconds', max(p."picked_at")), p."league_id", ceil(p."pick"::numeric / t."teams")::int
FROM "draft_picks" p
INNER JOIN (SELECT "league_id", count(*) AS "teams" FROM "draft_teams" GROUP BY "league_id") t ON t."league_id" = p."league_id"
GROUP BY p."league_id", ceil(p."pick"::numeric / t."teams")::int
ORDER BY p."league_id", 4;
