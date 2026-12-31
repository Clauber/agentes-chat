import { and, type Database, eq, type SQL, schema, sql } from "@agenteschat/db";
import { recordAudit } from "../audit";
import { caches } from "../cache";
import { ConflictError } from "../errors";
import { can, getMembership, type Membership } from "../organizations";
import { maySql } from "../permissions";
import { cleanAccess } from "../vault/access";

const { connectorConnections, organizationMemberRoles } = schema;
type ConnectorConnection = typeof connectorConnections.$inferSelect;

/**
 * Who a team connection is for (ADR 0350): everyone, or the people who hold one of its roles or are named on it. An
 * agent uses it only for them, whoever gave it to the agent (`closedToRun` in `personal-use.ts`, asked by the Tool
 * Gateway for every tool of a connection), and only they give it to an agent. Who manages connectors sets it and still
 * sees the connection, to change or remove it, without being one of them: an administrator isn't let in by that key.
 * A personal connection has no audience: it is its person's (`personal.ts`).
 */
export interface ConnectionAudience {
  everyone: boolean;
  roleIds: string[];
  userIds: string[];
}

/** The columns that say who a connection is for. */
export type AudienceOf = Pick<
  ConnectorConnection,
  "ownerUserId" | "audienceEveryone" | "audienceRoleIds" | "audienceUserIds"
>;

export const connectionAudience = (c: AudienceOf): ConnectionAudience => ({
  everyone: c.audienceEveryone,
  roleIds: [...c.audienceRoleIds],
  userIds: [...c.audienceUserIds],
});

/** Whether a connection is one for some people of the team only. */
export const isLimited = (c: AudienceOf) => c.ownerUserId === null && !c.audienceEveryone;

/** Whether the connection is for this person (`null`: nobody is behind it). A personal one isn't this rule's. */
export const isFor = (c: AudienceOf, person: { userId: string; roleIds: readonly string[] } | null) =>
  !isLimited(c) ||
  (person !== null &&
    (c.audienceUserIds.includes(person.userId) || person.roleIds.some((id) => c.audienceRoleIds.includes(id))));

/**
 * `isFor` where a person acts outside a run (a button, a link they paste, a routine they made): whether the connection
 * is for them, as the member they are now. `userId` null: nobody is behind it.
 */
export async function openTo(db: Database, connection: AudienceOf & { orgId: string }, userId: string | null) {
  if (!isLimited(connection)) return true;
  const membership = userId === null ? null : await getMembership(db, userId, connection.orgId);
  return userId !== null && membership !== null && isFor(connection, { userId, roleIds: membership.roleIds });
}

/** `isFor` as a condition over `connector_connections`. */
export const isForSql = (userId: string | null): SQL =>
  userId === null
    ? sql`(${connectorConnections.ownerUserId} is not null or ${connectorConnections.audienceEveryone})`
    : sql`(${connectorConnections.ownerUserId} is not null or ${connectorConnections.audienceEveryone}
        or ${userId}::text = any(${connectorConnections.audienceUserIds})
        or exists (select 1 from ${organizationMemberRoles} ccr where ccr.org_id = ${connectorConnections.orgId}
          and ccr.user_id = ${userId}::text and ccr.role_id = any(${connectorConnections.audienceRoleIds})))`;

/** Whether a person knows of a team connection: it is for them, or they manage connectors. */
export const knowsOf = (c: AudienceOf, actorId: string, membership: Membership) =>
  isFor(c, { userId: actorId, roleIds: membership.roleIds }) || can(membership, "manage_connectors");

/** `knowsOf` as a condition over `connector_connections`. */
export const knowsOfSql = (userId: string): SQL =>
  sql`(${isForSql(userId)} or ${maySql(connectorConnections.orgId, sql`${userId}::text`, "manage_connectors")})`;

/** Sets who a team connection is for. The caller has checked that `actorId` manages it (`connectionFor`, `change`). */
export async function setAudience(
  db: Database,
  actorId: string,
  connection: ConnectorConnection,
  audience: ConnectionAudience,
): Promise<ConnectorConnection> {
  const { orgId, id } = connection;
  if (connection.ownerUserId)
    throw new ConflictError("A personal connection is its person's alone", "connector.audience_personal");
  const { audienceEveryone, audienceRoleIds, audienceUserIds } = await cleanAccess(db, orgId, "team", {
    ...audience,
    allAgents: true,
    agentIds: [],
  });
  const row = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(connectorConnections)
      .set({ audienceEveryone, audienceRoleIds, audienceUserIds, updatedAt: new Date() })
      .where(and(eq(connectorConnections.id, id), eq(connectorConnections.orgId, orgId)))
      .returning();
    if (!saved) throw new Error("connection update returned nothing");
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "connector.audience_changed",
      target: { type: "connector_connection", id },
      details: {
        label: saved.label,
        everyone: audienceEveryone,
        roleIds: audienceRoleIds,
        userIds: audienceUserIds,
      },
    });
    return saved;
  });
  caches.connections.delete(`${orgId}:active`);
  return row;
}
