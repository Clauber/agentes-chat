ALTER TABLE "connector_connections" ADD COLUMN "audience_everyone" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_connections" ADD COLUMN "audience_role_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_connections" ADD COLUMN "audience_user_ids" text[] DEFAULT '{}' NOT NULL;