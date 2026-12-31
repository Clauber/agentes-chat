import { and, asc, type Database, type Executor, eq, inArray, isNull, ne, schema, sql } from "@agenteschat/db";
import { administratorIds } from "./audience";
import { recordAudit } from "./audit";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { can, type Membership } from "./organizations";
import { RIGHT_HAND, rightHandText } from "./right-hand";
import type { SkillRow } from "./skills";

const { agents, agentSkills, skills, organizationMemberRoles, organizationMembers, orgRoles } = schema;

/*
 * Who sees and edits a team skill (ADR 0348): its person responsible, then three levels (edits, suggests, only uses)
 * for everyone, for the people and roles named, and for the agents that have it on. With `everyone` at `none`, whoever
 * isn't named doesn't see it, and no agent uses it for them. What waits is decided by the person responsible, by the
 * people of a role beside them, or by an agent. A personal skill is its person's alone.
 */

export type SkillLevel = schema.SkillLevel;
export const SKILL_LEVELS = ["edit", "suggest", "use"] as const satisfies readonly SkillLevel[];

type Viewer = Pick<Membership, "permissions" | "roleIds"> | null;

/** What of a skill says who may do what with it. */
export type SkillAccessFields = Pick<
  SkillRow,
  | "ownerUserId"
  | "responsibleUserId"
  | "approverRoleId"
  | "everyoneLevel"
  | "editorUserIds"
  | "editorRoleIds"
  | "suggesterUserIds"
  | "suggesterRoleIds"
  | "viewerUserIds"
  | "viewerRoleIds"
>;

/** `SkillAccessFields` as columns, for a query that then asks `personSkillLevel` who sees each row. */
export const SKILL_ACCESS_COLUMNS = {
  ownerUserId: skills.ownerUserId,
  responsibleUserId: skills.responsibleUserId,
  approverRoleId: skills.approverRoleId,
  everyoneLevel: skills.everyoneLevel,
  editorUserIds: skills.editorUserIds,
  editorRoleIds: skills.editorRoleIds,
  suggesterUserIds: skills.suggesterUserIds,
  suggesterRoleIds: skills.suggesterRoleIds,
  viewerUserIds: skills.viewerUserIds,
  viewerRoleIds: skills.viewerRoleIds,
};

/** People and roles on one of a skill's lists. */
export interface SkillPeople {
  userIds: string[];
  roleIds: string[];
}

/** "Quem pode editar" and "Quem pode ver e usar" as the apps read and save them. */
export interface SkillAccess {
  /**
   * What every member may do; the highest level a person gets, from here or a list below, is theirs. `none`: only who
   * is named sees it.
   */
  everyone: schema.SkillEveryone;
  editors: SkillPeople;
  suggesters: SkillPeople;
  /** Who only sees and uses it, kept while `everyone` is `none`. */
  users: SkillPeople;
  /** What the agents that have it on may do; null: the workspace's "Agentes melhoram as skills sozinhos". */
  agents: SkillLevel | null;
  /** The agent that lets in what others suggest once it passes; null: a person does. */
  approverAgentId: string | null;
  /** The role whose people decide what waits, beside the person responsible; null: that person, or the agent. */
  approverRoleId: string | null;
}

export const skillAccessOf = (
  s: SkillAccessFields & Pick<SkillRow, "agentsLevel" | "approverAgentId">,
): SkillAccess => ({
  everyone: s.everyoneLevel,
  editors: { userIds: s.editorUserIds, roleIds: s.editorRoleIds },
  suggesters: { userIds: s.suggesterUserIds, roleIds: s.suggesterRoleIds },
  users: { userIds: s.viewerUserIds, roleIds: s.viewerRoleIds },
  agents: s.agentsLevel,
  approverAgentId: s.approverAgentId,
  approverRoleId: s.approverRoleId,
});

/**
 * Whether the person answers for the skill: their own change to it is live at once, and they decide what waits. A
 * personal skill's person, a team skill's person responsible, or who manages agents when nobody is.
 */
export const answersForSkill = (s: SkillAccessFields, userId: string, membership: Viewer) =>
  !!membership &&
  (s.ownerUserId
    ? s.ownerUserId === userId
    : s.responsibleUserId
      ? s.responsibleUserId === userId
      : can(membership, "manage_agents"));

/** Whether the person holds the role that approves this team skill's changes. */
const approvesByRole = (s: SkillAccessFields, membership: Viewer) =>
  !!membership && !s.ownerUserId && !!s.approverRoleId && membership.roleIds.includes(s.approverRoleId);

/** Whether the person decides what waits on the skill: who answers for it, and the people of the role that approves. */
export const decidesForSkill = (s: SkillAccessFields, userId: string, membership: Viewer) =>
  answersForSkill(s, userId, membership) || approvesByRole(s, membership);

/** The skills the workspace's right hand has on, by id, personal ones too. */
export async function rightHandSkills(db: Executor, orgId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: agentSkills.skillId })
    .from(agentSkills)
    .innerJoin(agents, eq(agents.id, agentSkills.agentId))
    .where(and(eq(agentSkills.orgId, orgId), eq(agentSkills.enabled, true), eq(agents.builtin, RIGHT_HAND)));
  return new Set(rows.map((r) => r.id));
}

type OneSkill = Pick<SkillRow, "id" | "orgId" | "ownerUserId">;

/**
 * Whether a team skill is on for the right hand, deleted ones too (they come back on): text everyone's own conversation
 * with it obeys, so only an administrator lets a change in (`writesAgent`), whoever answers for it.
 */
export const onRightHand = async (db: Executor, s: OneSkill): Promise<boolean> =>
  !s.ownerUserId && (await rightHandSkills(db, s.orgId)).has(s.id);

/** Whether what `membership` writes in the skill waits for an administrator (`onRightHand`), whatever their level. */
export const waitsForAdmins = async (db: Executor, s: OneSkill, membership: Viewer): Promise<boolean> =>
  !can(membership, "administrator") && (await onRightHand(db, s));

/** Refuses `membership` a change of a team skill the right hand has on, unless they are an administrator. */
export async function requireRightHandWriter(db: Executor, membership: Viewer, s: OneSkill) {
  if (await waitsForAdmins(db, s, membership)) throw rightHandText();
}

/** Whether the person's own change is live at once: they answer for the skill, and it waits for no administrator. */
export const writesSkillNow = async (
  db: Executor,
  s: SkillAccessFields & OneSkill,
  userId: string,
  membership: Viewer,
): Promise<boolean> => answersForSkill(s, userId, membership) && !(await waitsForAdmins(db, s, membership));

/**
 * Who sets its levels, passes it on or deletes it: who answers for it, and who manages agents on a team skill. Managing
 * agents alone changes no word of it (ADR 0348 §2): past that they suggest, or make themselves responsible first.
 */
export const managesSkill = (s: SkillAccessFields, userId: string, membership: Viewer) =>
  answersForSkill(s, userId, membership) || (!s.ownerUserId && can(membership, "manage_agents"));

/** A person's level on a skill. Null: they don't see it (someone else's, or a team one that isn't for them). */
export function personSkillLevel(s: SkillAccessFields, userId: string, membership: Viewer): SkillLevel | null {
  if (!membership) return null;
  if (s.ownerUserId) return s.ownerUserId === userId ? "edit" : null;
  const named = (userIds: string[], roleIds: string[]) =>
    userIds.includes(userId) || roleIds.some((id) => membership.roleIds.includes(id));
  if (answersForSkill(s, userId, membership) || s.everyoneLevel === "edit" || named(s.editorUserIds, s.editorRoleIds))
    return "edit";
  if (
    s.everyoneLevel === "suggest" ||
    named(s.suggesterUserIds, s.suggesterRoleIds) ||
    // Who decides on a skill reads it, closed to them or not.
    approvesByRole(s, membership) ||
    managesSkill(s, userId, membership)
  )
    return "suggest";
  return s.everyoneLevel === "use" || named(s.viewerUserIds, s.viewerRoleIds) ? "use" : null;
}

/** Whether the person sees the skill: its page, its text, its name in a list. */
export const seesSkill = (s: SkillAccessFields, userId: string, membership: Viewer) =>
  personSkillLevel(s, userId, membership) !== null;

/** Whether a team skill is only of who is named: a run uses it only for a person who sees it. */
export const isRestricted = (s: Pick<SkillRow, "ownerUserId" | "everyoneLevel">) =>
  !s.ownerUserId && s.everyoneLevel === "none";

/** What the person reading a skill may do with it, for the apps. */
export interface SkillViewer {
  level: SkillLevel;
  /** Sets its levels and passes it on (`managesSkill`). */
  manages: boolean;
  /** Their own change is live at once, and what waits is theirs to decide (`writesSkillNow`). */
  answers: boolean;
  /** False: only administrators delete it, since the right hand has it on. Absent: who manages it does. */
  deletes?: false;
}

export function skillViewer(
  s: { ownerUserId: string | null; responsibleUserId: string | null; access: Omit<SkillAccess, "approverAgentId"> },
  userId: string,
  membership: Viewer,
  /** The right hand has it on (`onRightHand`). */
  rightHand: boolean,
): SkillViewer {
  const fields: SkillAccessFields = {
    ownerUserId: s.ownerUserId,
    responsibleUserId: s.responsibleUserId,
    approverRoleId: s.access.approverRoleId,
    everyoneLevel: s.access.everyone,
    editorUserIds: s.access.editors.userIds,
    editorRoleIds: s.access.editors.roleIds,
    suggesterUserIds: s.access.suggesters.userIds,
    suggesterRoleIds: s.access.suggesters.roleIds,
    viewerUserIds: s.access.users.userIds,
    viewerRoleIds: s.access.users.roleIds,
  };
  const level = personSkillLevel(fields, userId, membership) ?? "use";
  const waits = rightHand && !can(membership, "administrator");
  return {
    level: waits && level === "edit" ? "suggest" : level,
    manages: managesSkill(fields, userId, membership),
    answers: !waits && answersForSkill(fields, userId, membership),
    ...(waits ? { deletes: false } : {}),
  };
}

/** What the agents that have it on may do with it: its own level, else the workspace's switch. */
export async function agentsSkillLevel(db: Database, s: Pick<SkillRow, "orgId" | "agentsLevel">): Promise<SkillLevel> {
  if (s.agentsLevel) return s.agentsLevel;
  return (await workspaceAgentsImprove(db, s.orgId)) ? "edit" : "use";
}

/** The workspace's "Agentes melhoram as skills sozinhos" (on by default). */
export async function workspaceAgentsImprove(db: Database, orgId: string) {
  const [row] = await db
    .select({ on: schema.organizationSettings.agentsImproveSkills })
    .from(schema.organizationSettings)
    .where(eq(schema.organizationSettings.orgId, orgId));
  return row?.on ?? true;
}

/** The workspace's owner, who answers for a skill nobody else does. */
export async function workspaceOwnerId(db: Executor, orgId: string) {
  const [row] = await db
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.role, "owner")))
    .orderBy(asc(organizationMembers.createdAt))
    .limit(1);
  return row?.userId ?? null;
}

/** What each named list holds at most. */
const MAX_PEOPLE = 500;
const MAX_ROLES = 100;

/** What `setSkillAccess` changes; what is absent stays. */
export interface SkillAccessInput extends Partial<SkillAccess> {
  /** Who answers for it from now on. The person before keeps editing it. */
  responsibleUserId?: string;
}

/**
 * Saves who edits a team skill, on a row its caller already checked (`managesSkill`). Someone no longer in the
 * workspace drops out of the lists, a person or role on both keeps the higher level, and the person responsible, who
 * always edits, is on neither. Audited as `skill.access_changed`, and `skill.responsible_changed` when it passes on.
 */
export async function setSkillAccess(
  db: Database,
  actorId: string,
  s: SkillRow,
  input: SkillAccessInput,
): Promise<SkillRow> {
  if (s.ownerUserId) {
    const { agents: level, ...people } = input;
    if (Object.values(people).some((v) => v !== undefined))
      throw new ValidationError("A personal skill is its person's alone", "skill.personal_access");
    if (level === undefined) return s;
  }
  return db.transaction(async (tx) => {
    const [now] = await tx
      .select()
      .from(skills)
      .where(and(eq(skills.id, s.id), eq(skills.orgId, s.orgId), eq(skills.scopeVersion, s.scopeVersion)))
      .for("update");
    if (!now) throw new NotFoundError("Skill not found");
    const was = skillAccessOf(now);
    const responsible = input.responsibleUserId ?? now.responsibleUserId;
    const passed = responsible !== now.responsibleUserId;
    const editors = {
      userIds: [
        ...(input.editors ?? was.editors).userIds,
        ...(passed && now.responsibleUserId ? [now.responsibleUserId] : []),
      ],
      roleIds: (input.editors ?? was.editors).roleIds,
    };
    const suggesters = input.suggesters ?? was.suggesters;
    const everyone = input.everyone ?? was.everyone;
    // Everyone sees it: a list of who may see it says nothing, and would come back unseen the day it closes again.
    const users = everyone === "none" ? (input.users ?? was.users) : { userIds: [], roleIds: [] };
    // FOR SHARE on the member rows read, as an agent's editors: a removeMember either waits for it or is seen by it.
    const asked = [
      ...new Set([
        ...editors.userIds,
        ...suggesters.userIds,
        ...users.userIds,
        ...(passed && responsible ? [responsible] : []),
      ]),
    ];
    const here = new Set(
      asked.length
        ? (
            await tx
              .select({ userId: organizationMembers.userId })
              .from(organizationMembers)
              .where(and(eq(organizationMembers.orgId, s.orgId), inArray(organizationMembers.userId, asked)))
              .for("share")
          ).map((m) => m.userId)
        : [],
    );
    if (passed && !(responsible && here.has(responsible)))
      throw new ValidationError("Only a member of the workspace answers for a skill", "skill.responsible_not_member");
    const editorIds = [...new Set(editors.userIds)].filter((id) => here.has(id) && id !== responsible);
    const suggesterIds = [...new Set(suggesters.userIds)].filter(
      (id) => here.has(id) && id !== responsible && !editorIds.includes(id),
    );
    const editorRoles = [...new Set(editors.roleIds)];
    const suggesterRoles = [...new Set(suggesters.roleIds)].filter((id) => !editorRoles.includes(id));
    const viewerIds = [...new Set(users.userIds)].filter(
      (id) => here.has(id) && id !== responsible && !editorIds.includes(id) && !suggesterIds.includes(id),
    );
    if (editorIds.length + suggesterIds.length + viewerIds.length > MAX_PEOPLE)
      throw new ValidationError(`At most ${MAX_PEOPLE} people`);
    const viewerRoles = [...new Set(users.roleIds)].filter(
      (id) => !editorRoles.includes(id) && !suggesterRoles.includes(id),
    );
    const roles = [...editorRoles, ...suggesterRoles, ...viewerRoles];
    if (roles.length > MAX_ROLES) throw new ValidationError(`At most ${MAX_ROLES} roles`);
    if (roles.length > 0) {
      const known = await tx
        .select({ id: orgRoles.id })
        .from(orgRoles)
        .where(and(eq(orgRoles.orgId, s.orgId), eq(orgRoles.kind, "custom"), inArray(orgRoles.id, roles)));
      if (known.length !== roles.length) throw new ValidationError("Every role must be one of the workspace's");
    }
    // One approves: naming the agent, the role or neither takes the place of whichever it was.
    if (input.approverAgentId && input.approverRoleId)
      throw new ValidationError("An agent or a role approves a skill's changes, not both", "skill.two_approvers");
    const picked = input.approverAgentId !== undefined || input.approverRoleId !== undefined;
    const approver = picked ? (input.approverAgentId ?? null) : was.approverAgentId;
    const approverRole = picked ? (input.approverRoleId ?? null) : was.approverRoleId;
    if (approverRole && approverRole !== was.approverRoleId) {
      const [role] = await tx
        .select({ id: orgRoles.id })
        .from(orgRoles)
        .where(and(eq(orgRoles.id, approverRole), eq(orgRoles.orgId, s.orgId), eq(orgRoles.kind, "custom")));
      if (!role) throw new ValidationError("This role isn't in the workspace", "skill.approver_not_here");
    }
    if (approver && approver !== was.approverAgentId) {
      const [agent] = await tx
        .select({ id: agents.id })
        .from(agents)
        .where(
          and(eq(agents.id, approver), eq(agents.orgId, s.orgId), isNull(agents.archivedAt), isNull(agents.deletedAt)),
        );
      if (!agent) throw new ValidationError("This agent isn't in the workspace", "skill.approver_not_here");
    }
    const [row] = await tx
      .update(skills)
      .set({
        approverAgentId: approver,
        approverRoleId: approverRole,
        responsibleUserId: responsible,
        everyoneLevel: everyone,
        editorUserIds: editorIds,
        editorRoleIds: editorRoles,
        suggesterUserIds: suggesterIds,
        suggesterRoleIds: suggesterRoles,
        viewerUserIds: viewerIds,
        viewerRoleIds: viewerRoles,
        agentsLevel: input.agents === undefined ? was.agents : input.agents,
      })
      .where(eq(skills.id, s.id))
      .returning();
    if (!row) throw new NotFoundError("Skill not found");
    const to = skillAccessOf(row);
    const audit = (action: string, details: Record<string, unknown>) =>
      recordAudit(tx as unknown as Database, {
        orgId: s.orgId,
        actor: { type: "person", id: actorId },
        action,
        target: { type: "skill", id: s.id },
        details: { name: s.name, ...details },
      });
    if (passed) await audit("skill.responsible_changed", { from: now.responsibleUserId, to: responsible });
    if (JSON.stringify(to) !== JSON.stringify(was)) await audit("skill.access_changed", { from: was, to });
    return row;
  });
}

/** Refused, in words for whoever asked: they may not `act` on this team skill. */
export function skillRefusal(act: "suggest" | "change" | "decide" | "manage") {
  if (act === "decide")
    return new ForbiddenError("Only the person responsible for this skill can do this", "skill.not_responsible");
  if (act === "manage")
    return new ForbiddenError(
      "Only the person responsible for this skill or who manages agents can do this",
      "skill.not_manager",
    );
  return new ForbiddenError(
    act === "change" ? "Your changes to this skill need approval" : "You can use this skill, not change it",
    act === "change" ? "skill.not_editor" : "skill.not_suggester",
  );
}

/**
 * Who decides what waits on a skill, as member ids: its person (personal), its person responsible, else who manages
 * agents (`answersForSkill`). On one the right hand has on, those of them who are administrators, else all of these.
 */
export async function skillDeciders(
  db: Executor,
  s: OneSkill & Pick<SkillRow, "responsibleUserId">,
  managers: () => Promise<string[]>,
): Promise<string[]> {
  const one = s.ownerUserId ?? s.responsibleUserId;
  return amongAdmins(db, s, one ? [one] : await managers());
}

async function amongAdmins(db: Executor, s: OneSkill, asked: string[]) {
  if (!(await onRightHand(db, s))) return asked;
  const admins = await administratorIds(db, s.orgId);
  const able = asked.filter((id) => admins.includes(id));
  return able.length > 0 ? able : admins;
}

/**
 * Who is asked about a change that waits: the people of the role that approves, but for its author, else who answers for
 * the skill (`skillDeciders`), as when nobody else holds the role.
 */
export async function skillChangeDeciders(
  db: Executor,
  s: OneSkill & Pick<SkillRow, "responsibleUserId" | "approverRoleId">,
  authorId: string | null,
  managers: () => Promise<string[]>,
): Promise<string[]> {
  if (!s.ownerUserId && s.approverRoleId) {
    const holders = await db
      .select({ userId: organizationMemberRoles.userId })
      .from(organizationMemberRoles)
      .where(
        and(
          eq(organizationMemberRoles.orgId, s.orgId),
          eq(organizationMemberRoles.roleId, s.approverRoleId),
          authorId ? ne(organizationMemberRoles.userId, authorId) : undefined,
        ),
      );
    if (holders.length > 0)
      return amongAdmins(
        db,
        s,
        holders.map((h) => h.userId),
      );
  }
  return skillDeciders(db, s, managers);
}

/**
 * The person leaves the workspace: `heir` answers for their skills, and they leave every skill's lists. Answers with the
 * skills passed on, whose waiting changes the heir is asked about once this is saved (`reaskSkillChanges`).
 */
export async function passSkillsOn(db: Pick<Database, "update">, orgId: string, userId: string, heir: string | null) {
  const passed = await db
    .update(skills)
    .set({
      responsibleUserId: heir,
      // The heir always edits them now: off the lists.
      ...(heir
        ? {
            editorUserIds: sql`array_remove(${skills.editorUserIds}, ${heir}::text)`,
            suggesterUserIds: sql`array_remove(${skills.suggesterUserIds}, ${heir}::text)`,
            viewerUserIds: sql`array_remove(${skills.viewerUserIds}, ${heir}::text)`,
          }
        : {}),
    })
    .where(and(eq(skills.orgId, orgId), eq(skills.responsibleUserId, userId)))
    .returning({ id: skills.id });
  await db
    .update(skills)
    .set({
      editorUserIds: sql`array_remove(${skills.editorUserIds}, ${userId}::text)`,
      suggesterUserIds: sql`array_remove(${skills.suggesterUserIds}, ${userId}::text)`,
      viewerUserIds: sql`array_remove(${skills.viewerUserIds}, ${userId}::text)`,
    })
    .where(
      and(
        eq(skills.orgId, orgId),
        sql`${userId}::text = any(${skills.editorUserIds} || ${skills.suggesterUserIds} || ${skills.viewerUserIds})`,
      ),
    );
  return passed.map((s) => s.id);
}
