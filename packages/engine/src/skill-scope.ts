import { and, type Database, eq, isNull, or, schema, sql } from "@agenteschat/db";
import { recordAgentActions } from "./agent-actions";
import { editsAgentSql } from "./audience";
import { recordAudit } from "./audit";
import { looksLikeSecret } from "./context/items";
import { ConflictError, ForbiddenError, isUniqueViolation, NotFoundError } from "./errors";
import { resolveSkillChange } from "./notification-producers";
import { can, requirePermission } from "./organizations";
import { RIGHT_HAND } from "./right-hand";
import { requireRightHandWriter } from "./skill-access";
import { dropChangeFiles, type SkillChangeDeps } from "./skill-changes";
import { queueSkillDescribe } from "./skill-library";
import { NEW_ACCESS } from "./skills";
import type { ToolContext } from "./tools/types";

const { skills, skillFiles, skillChanges, skillVersions } = schema;
export type SkillScope = "personal" | "team";

const ownedSkill = (orgId: string, person: string) =>
  and(
    eq(skills.orgId, orgId),
    isNull(skills.deletedAt),
    or(
      eq(skills.ownerUserId, person),
      // A team skill's person responsible, never who merely edits its agent or manages the workspace.
      and(isNull(skills.ownerUserId), eq(skills.responsibleUserId, person)),
    ),
  );

const missing = () =>
  new NotFoundError(
    "No skill of yours matches. Only the person who owns a personal skill or answers for a team skill can change its audience.",
  );

/** Check ownership before asking, and check again under the lock when acting on the answer. */
export async function requireOwnSkill(db: Database, orgId: string, person: string, reference: string) {
  await requirePermission(db, person, orgId, "read");
  const ref = reference.trim();
  const [row, other] = await db
    .select({ id: skills.id, name: skills.name, title: skills.title, version: skills.version })
    .from(skills)
    .where(
      and(
        ownedSkill(orgId, person),
        or(eq(skills.slug, ref.toLowerCase()), eq(skills.title, ref), sql`${skills.id}::text = ${ref}`),
      ),
    )
    .limit(2);
  if (!row) throw missing();
  if (other) throw new ConflictError("More than one skill of yours matches. Ask for the skill's link and use its id.");
  return row;
}

/**
 * Moving the same skill keeps its id and file references. Its new audience starts with this version,
 * never with earlier uses, text, diffs, pending updates or changes that wait. A team skill nobody answers for belongs to
 * the workspace: editing its agent or managing the workspace doesn't make it the requester's.
 */
export async function changeSkillScope(
  ctx: ToolContext,
  person: string,
  expected: { id: string; version: number },
  scope: SkillScope,
  askedAt?: Date,
  deps: Pick<SkillChangeDeps, "blobs" | "pubsub"> = {},
) {
  const { orgId } = ctx;
  const owner = scope === "personal" ? person : null;
  try {
    const { waited, ...moved } = await ctx.db.transaction(async (tx) => {
      const db = tx as unknown as Database;
      const membership = await requirePermission(db, person, orgId, "read");
      const [s] = await db
        .select()
        .from(skills)
        .where(and(ownedSkill(orgId, person), eq(skills.id, expected.id)))
        .for("update");
      if (!s) throw missing();
      if (s.ownerUserId === owner) return { skill: s, changed: false, waited: [] };
      if (s.version !== expected.version || (askedAt && s.updatedAt > askedAt))
        throw new ConflictError(
          "The skill changed after the question. Nothing moved. Have the author review the new version first.",
        );
      await requireRightHandWriter(db, membership, s);
      if (!owner && looksLikeSecret(`${s.description}\n${s.body}`))
        throw new ForbiddenError("Remove the credential from this skill before sharing it.");
      // Editors open before this move must not publish a draft to a different audience.
      const version = s.version + 1;
      const now = new Date();
      const [skill] = await db
        .update(skills)
        .set({
          ownerUserId: owner,
          createdByUserId: person,
          ...NEW_ACCESS,
          responsibleUserId: owner ? null : person,
          version,
          scopeVersion: version,
          scopeChangedAt: now,
          updatedAt: now,
          useCount: 0,
          lastUsedAt: null,
          defaultForNewAgents: false,
          lastUpdate: null,
          pendingUpdate: null,
          linkBase: null,
          autoUpdate: false,
          autoUpdateUserId: null,
          updateError: null,
          ...(s.sourceVia
            ? { source: "manual", sourceUrl: null, sourceVia: null, sourceHash: null, sourceByFolder: false }
            : {}),
          // A generated summary may quote an earlier body even when the description hasn't changed.
          title: s.titleByPerson ? s.title : null,
          summary: null,
          icon: null,
          describedHash: null,
        })
        .where(and(eq(skills.orgId, orgId), eq(skills.id, s.id)))
        .returning();
      if (!skill) throw new NotFoundError("Skill not found");
      await db.delete(skillVersions).where(eq(skillVersions.skillId, s.id));
      const waited = await db
        .delete(skillChanges)
        .where(eq(skillChanges.skillId, s.id))
        .returning({ id: skillChanges.id });
      // The previous version is no longer readable. Keep the existing rows so a move never bills another upload.
      await db
        .update(skillFiles)
        .set({ version })
        .where(and(eq(skillFiles.orgId, orgId), eq(skillFiles.skillId, s.id), eq(skillFiles.version, s.version)));
      // A personal assignment can never become a way to add instructions to someone else's agent.
      await db.execute(sql`update agent_skills a set enabled = false
        where a.org_id = ${orgId} and a.skill_id = ${s.id} and a.enabled
        and not exists (select 1 from agents ag where ag.id = a.agent_id and ag.org_id = a.org_id
          and ${editsAgentSql("ag", sql`${person}::text`)}
          and (ag.builtin is distinct from ${RIGHT_HAND} or ${can(membership, "administrator")}))`);
      await queueSkillDescribe(db, orgId, s.id);
      await recordAudit(db, {
        orgId,
        actor: { type: "agent", id: ctx.agentId },
        action: "skill.scope_changed",
        target: { type: "skill", id: s.id },
        onBehalfOfUserId: person,
        runId: ctx.runId,
        channelId: ctx.channelId,
        details: { name: s.name, scope, version },
      });
      await recordAgentActions(db, ctx, [
        {
          kind: "skill.scope_changed",
          target: { type: "skill", id: s.id, title: s.name },
          params: { name: s.name, scope },
          // A later request can change it again. Generic Undo is also available to other people's agent admins.
          final: true,
        },
      ]);
      return { skill, changed: true, waited };
    });
    if (waited.length > 0) {
      const at = { ...deps, db: ctx.db };
      await dropChangeFiles(at, moved.skill).catch(() => {});
      for (const c of waited) await resolveSkillChange(at, orgId, c.id).catch(() => {});
    }
    return moved;
  } catch (error) {
    // The partial unique indexes also protect a removed name and a destination created concurrently.
    if (isUniqueViolation(error))
      throw new ConflictError("A skill already has this name in that library. Nothing was changed.");
    throw error;
  }
}
