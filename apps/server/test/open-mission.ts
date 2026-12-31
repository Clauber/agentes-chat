import { and, asc, eq, schema } from "@agenteschat/db";
import { createMission, type MissionDeps, startMission } from "@agenteschat/engine";
import type { TestServer } from "./harness";

/**
 * A mission as one opened before they were retired (the routes open and start none any more, `MISSIONS_RETIRED`):
 * its owner is the workspace's.
 */
const depsOf = (t: TestServer): MissionDeps => ({ db: t.db, hub: t.engine.machineHub });

async function ownerOf(t: TestServer, orgId: string) {
  const [owner] = await t.db
    .select({ id: schema.organizationMembers.userId })
    .from(schema.organizationMembers)
    .where(and(eq(schema.organizationMembers.orgId, orgId), eq(schema.organizationMembers.role, "owner")))
    .orderBy(asc(schema.organizationMembers.createdAt))
    .limit(1);
  if (!owner) throw new Error("the workspace has no owner");
  return owner.id;
}

export const openMission = async (t: TestServer, orgId: string, input: Parameters<typeof createMission>[3]) =>
  createMission(depsOf(t), await ownerOf(t, orgId), orgId, input);

export const beginMission = async (t: TestServer, orgId: string, missionId: string) =>
  startMission(depsOf(t), await ownerOf(t, orgId), orgId, missionId);
