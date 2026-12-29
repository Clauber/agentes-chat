ALTER TABLE "telegram_updates" ADD COLUMN IF NOT EXISTS "file_id" text;--> statement-breakpoint
ALTER TABLE "telegram_updates" ADD COLUMN IF NOT EXISTS "file_name" text;--> statement-breakpoint
ALTER TABLE "telegram_updates" ADD COLUMN IF NOT EXISTS "file_type" text;--> statement-breakpoint
ALTER TABLE "telegram_updates" ADD COLUMN IF NOT EXISTS "file_size" bigint;