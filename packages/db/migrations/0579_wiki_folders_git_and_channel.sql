CREATE TABLE "wiki_folders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wiki_git_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"sync_id" uuid NOT NULL,
	"user_id" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"pulled" integer DEFAULT 0 NOT NULL,
	"pushed" integer DEFAULT 0 NOT NULL,
	"moved" integer DEFAULT 0 NOT NULL,
	"conflicts" integer DEFAULT 0 NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"commit" text,
	"error" text,
	"times" integer DEFAULT 1 NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- deploy-safe: the running version names no index in its insert, and "wiki_git_syncs_folder" below holds it to one connection
DROP INDEX "wiki_git_syncs_org";--> statement-breakpoint
ALTER TABLE "wiki_git_sync_files" ADD COLUMN "conflict_by" jsonb;--> statement-breakpoint
ALTER TABLE "wiki_git_sync_files" ADD COLUMN "page_version" integer;--> statement-breakpoint
ALTER TABLE "wiki_git_sync_files" ADD COLUMN "moved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wiki_git_syncs" ADD COLUMN "folder" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "wiki_git_syncs" ADD COLUMN "shares_limited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD COLUMN "audience_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "wiki_folders" ADD CONSTRAINT "wiki_folders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wiki_git_runs" ADD CONSTRAINT "wiki_git_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wiki_git_runs" ADD CONSTRAINT "wiki_git_runs_sync_id_wiki_git_syncs_id_fk" FOREIGN KEY ("sync_id") REFERENCES "public"."wiki_git_syncs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wiki_git_runs" ADD CONSTRAINT "wiki_git_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wiki_folders_org_id_folder_index" ON "wiki_folders" USING btree ("org_id","folder");--> statement-breakpoint
CREATE INDEX "wiki_git_runs_sync_at" ON "wiki_git_runs" USING btree ("sync_id","last_at");--> statement-breakpoint
CREATE INDEX "wiki_git_runs_org_id_index" ON "wiki_git_runs" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD CONSTRAINT "wiki_pages_audience_channel_id_channels_id_fk" FOREIGN KEY ("audience_channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wiki_git_syncs_folder" ON "wiki_git_syncs" USING btree ("org_id","folder");