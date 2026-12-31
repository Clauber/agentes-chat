CREATE TABLE "access_records" (
	"user_id" text NOT NULL,
	"day" date NOT NULL,
	"address" text NOT NULL,
	"client" text NOT NULL,
	"program" text NOT NULL,
	"os" text NOT NULL,
	"way" text NOT NULL,
	"country" text,
	"times" integer DEFAULT 0 NOT NULL,
	"told" boolean DEFAULT false NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "access_records_user_id_day_address_client_program_os_way_pk" PRIMARY KEY("user_id","day","address","client","program","os","way")
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "signed_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "live_activity_devices" ADD COLUMN "session_id" text;--> statement-breakpoint
CREATE INDEX "access_records_day_index" ON "access_records" USING btree ("day");--> statement-breakpoint
ALTER TABLE "live_activity_devices" ADD CONSTRAINT "live_activity_devices_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_activity_devices_session_id_index" ON "live_activity_devices" USING btree ("session_id");