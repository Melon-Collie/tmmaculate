CREATE TYPE "public"."tiebreaker" AS ENUM('points', 'head_to_head');--> statement-breakpoint
ALTER TABLE "leagues" ADD COLUMN "tiebreaker" "tiebreaker" DEFAULT 'points' NOT NULL;