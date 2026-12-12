ALTER TABLE "leagues" ADD COLUMN "trade_deadline" date;--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "waiver_hour" integer DEFAULT 8 NOT NULL;