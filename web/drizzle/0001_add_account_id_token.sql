CREATE TABLE "follower_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"social_account_id" text NOT NULL,
	"followers" integer NOT NULL,
	"captured_date" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"asset_id" text NOT NULL,
	"niche" text,
	"used_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "publication_targets" (
	"id" text PRIMARY KEY NOT NULL,
	"publication_id" text NOT NULL,
	"platform" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"platform_media_id" text,
	"failure_reason" text,
	"published_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "id_token" text;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "target_platforms" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "schedule_days" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "schedule_times" text;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "posts_per_day" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "default_platforms" text;--> statement-breakpoint
ALTER TABLE "follower_snapshots" ADD CONSTRAINT "follower_snapshots_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_targets" ADD CONSTRAINT "publication_targets_publication_id_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "follower_snapshots_account_date_idx" ON "follower_snapshots" USING btree ("social_account_id","captured_date");--> statement-breakpoint
CREATE INDEX "media_usage_provider_used_idx" ON "media_usage" USING btree ("provider","used_at");--> statement-breakpoint
CREATE INDEX "media_usage_asset_idx" ON "media_usage" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "publication_targets_pub_platform_idx" ON "publication_targets" USING btree ("publication_id","platform");--> statement-breakpoint
CREATE INDEX "publication_targets_publication_idx" ON "publication_targets" USING btree ("publication_id");