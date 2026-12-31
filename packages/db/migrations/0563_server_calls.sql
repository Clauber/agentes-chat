ALTER TABLE "instance_telemetry" ADD COLUMN "server_secret" text;--> statement-breakpoint
ALTER TABLE "instance_telemetry" ADD COLUMN "calls_granted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_telemetry" ADD COLUMN "calls_asked_at" timestamp with time zone;