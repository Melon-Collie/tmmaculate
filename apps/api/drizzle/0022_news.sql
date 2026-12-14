ALTER TYPE "public"."notice_kind" ADD VALUE 'trade_news';--> statement-breakpoint
ALTER TYPE "public"."notice_kind" ADD VALUE 'comment';--> statement-breakpoint
ALTER TABLE "email_settings" ADD COLUMN "trade_news" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "email_settings" ADD COLUMN "comments" boolean DEFAULT true NOT NULL;