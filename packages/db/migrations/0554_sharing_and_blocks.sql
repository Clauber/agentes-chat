CREATE TABLE "person_blocks" (
	"org_id" uuid NOT NULL,
	"blocker_id" text NOT NULL,
	"blocked_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_blocks_org_id_blocker_id_blocked_id_pk" PRIMARY KEY("org_id","blocker_id","blocked_id")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ai_sharing" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ai_sharing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "call_participants" ADD COLUMN "sharing_asked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_clips" ADD COLUMN "sharing_asked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "person_blocks" ADD CONSTRAINT "person_blocks_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_blocks" ADD CONSTRAINT "person_blocks_blocker_fk" FOREIGN KEY ("org_id","blocker_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_blocks" ADD CONSTRAINT "person_blocks_blocked_fk" FOREIGN KEY ("org_id","blocked_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "person_blocks_org_id_blocked_id_index" ON "person_blocks" USING btree ("org_id","blocked_id");