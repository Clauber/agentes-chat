ALTER TABLE "agent_addresses" ADD COLUMN "signature" jsonb;--> statement-breakpoint
ALTER TABLE "agent_mail_items" ADD COLUMN "signature" jsonb;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "mail_signature" jsonb;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "mail_signature_own" boolean DEFAULT true NOT NULL;