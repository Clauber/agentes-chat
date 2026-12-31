CREATE TABLE "skill_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"by_user_id" text,
	"by_agent_id" uuid,
	"run_id" uuid,
	"kind" text NOT NULL,
	"words" text,
	"base_version" integer NOT NULL,
	"from_version" integer,
	"description" text NOT NULL,
	"body" text NOT NULL,
	"metadata" jsonb,
	"source" jsonb,
	"files" text DEFAULT 'none' NOT NULL,
	"status" text DEFAULT 'checking' NOT NULL,
	"hold" text,
	"check" jsonb,
	"opinions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"applied_version" integer,
	"decided_by_user_id" text,
	"decided_by_agent_id" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_changes_skillId_number_unique" UNIQUE("skill_id","number")
);
--> statement-breakpoint
CREATE TABLE "skill_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"description" text NOT NULL,
	"body" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_versions_skillId_version_unique" UNIQUE("skill_id","version")
);
--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "responsible_user_id" text;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "approver_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "everyone_level" text DEFAULT 'suggest' NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "editor_user_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "editor_role_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "suggester_user_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "suggester_role_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "viewer_user_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "viewer_role_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "agents_level" text;--> statement-breakpoint
ALTER TABLE "skill_changes" ADD CONSTRAINT "skill_changes_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_changes" ADD CONSTRAINT "skill_changes_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_changes" ADD CONSTRAINT "skill_changes_by_agent_id_agents_id_fk" FOREIGN KEY ("by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_changes" ADD CONSTRAINT "skill_changes_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_changes" ADD CONSTRAINT "skill_changes_decided_by_agent_id_agents_id_fk" FOREIGN KEY ("decided_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD CONSTRAINT "skill_versions_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "skill_changes_org_id_status_index" ON "skill_changes" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "skill_changes_skill_id_created_at_index" ON "skill_changes" USING btree ("skill_id","created_at");--> statement-breakpoint
CREATE INDEX "skill_changes_org_id_by_user_id_index" ON "skill_changes" USING btree ("org_id","by_user_id");--> statement-breakpoint
CREATE INDEX "skill_versions_org_id_index" ON "skill_versions" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_responsible_user_id_users_id_fk" FOREIGN KEY ("responsible_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_approver_agent_id_agents_id_fk" FOREIGN KEY ("approver_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- ADR 0348: whoever made a team skill, or asked an agent for it, answers for it while they are still in the workspace,
-- else the owner of the agent that learned it, else the workspace's owner, who passes it on.
UPDATE "skills" s SET "responsible_user_id" = coalesce(
  (SELECT m."user_id" FROM "organization_members" m
    WHERE m."org_id" = s."org_id" AND m."user_id" = s."created_by_user_id"),
  (SELECT m."user_id" FROM "agent_actions" made JOIN "organization_members" m ON m."org_id" = made."org_id" AND m."user_id" = made."requested_by_user_id"
    WHERE s."created_by_user_id" IS NULL AND made."org_id" = s."org_id" AND made."target_type" = 'skill' AND made."target_id" = s."id"::text
      AND made."kind" = 'skill.created' AND made."params"->>'asked' = 'true' AND made."undone_at" IS NULL LIMIT 1),
  (SELECT m."user_id" FROM "agents" a JOIN "organization_members" m ON m."org_id" = a."org_id" AND m."user_id" = a."owner_user_id"
    WHERE a."id" = s."owner_agent_id" AND a."org_id" = s."org_id"),
  (SELECT m."user_id" FROM "organization_members" m WHERE m."org_id" = s."org_id" AND m."role" = 'owner'
    ORDER BY m."created_at" LIMIT 1))
  WHERE s."owner_user_id" IS NULL;--> statement-breakpoint
-- The lock and the skill's own switch become one level of its agents.
UPDATE "skills" SET "agents_level" = CASE WHEN "locked" OR NOT "agents_improve" THEN 'use' ELSE 'edit' END
  WHERE "locked" OR "agents_improve" IS NOT NULL;--> statement-breakpoint
-- The text a new version replaces is kept whoever writes it, the last 50 of each skill.
CREATE OR REPLACE FUNCTION skills_keep_version() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  INSERT INTO skill_versions (org_id, skill_id, version, description, body, metadata)
    VALUES (OLD.org_id, OLD.id, OLD.version, OLD.description, OLD.body, OLD.metadata)
    ON CONFLICT (skill_id, version) DO NOTHING;
  DELETE FROM skill_versions WHERE skill_id = OLD.id AND version <= OLD.version - 50;
  RETURN NULL;
END
$f$;--> statement-breakpoint
CREATE TRIGGER "skills_keep_version" AFTER UPDATE OF "version" ON "skills"
  FOR EACH ROW WHEN (NEW.version > OLD.version)
  EXECUTE FUNCTION skills_keep_version();
