CREATE TABLE "video_scripts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"social_account_id" text,
	"topic" text NOT NULL,
	"scene_count" integer NOT NULL,
	"scene_duration_s" integer NOT NULL,
	"credits_estimated" integer NOT NULL,
	"payload" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "monthly_credit_budget" integer;--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN "videos_per_month" integer;--> statement-breakpoint
ALTER TABLE "video_scripts" ADD CONSTRAINT "video_scripts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_scripts" ADD CONSTRAINT "video_scripts_social_account_id_social_accounts_id_fk" FOREIGN KEY ("social_account_id") REFERENCES "public"."social_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "video_scripts_user_id_idx" ON "video_scripts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "video_scripts_social_account_id_idx" ON "video_scripts" USING btree ("social_account_id");--> statement-breakpoint
CREATE INDEX "video_scripts_user_created_idx" ON "video_scripts" USING btree ("user_id","created_at");