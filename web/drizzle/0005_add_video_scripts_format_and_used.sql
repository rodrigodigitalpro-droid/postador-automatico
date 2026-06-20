ALTER TABLE "video_scripts" ADD COLUMN "format" text DEFAULT 'ferramentas' NOT NULL;--> statement-breakpoint
ALTER TABLE "video_scripts" ADD COLUMN "used" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "video_scripts" ADD COLUMN "used_at" timestamp;