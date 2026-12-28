import { and, type Executor, eq, or, type SQL, schema, sql } from "@agenteschat/db";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { getMembership } from "./organizations";

/**
 * One person blocking another in a workspace (ADR 0347). While it stands neither writes to the other in their direct
 * conversation nor calls them, and nothing the blocked one writes notifies who blocked them. Only who blocked reads
 * the list: the refusal below is the same for both, and names nobody.
 */

const { personBlocks } = schema;

/** The refusal both people get, so the blocked one can't tell a block from any other reason. */
const cantReach = () => new ForbiddenError("This can't be sent", "dm.unavailable");

/** Whether one of the two blocked the other, whichever it was. */
export async function blockedBetween(db: Executor, orgId: string, a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const [row] = await db
    .select({ by: personBlocks.blockerId })
    .from(personBlocks)
    .where(
      and(
        eq(personBlocks.orgId, orgId),
        or(
          and(eq(personBlocks.blockerId, a), eq(personBlocks.blockedId, b)),
          and(eq(personBlocks.blockerId, b), eq(personBlocks.blockedId, a)),
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Refuses what one of these two would send the other while either blocked the other. */
export async function requireContact(db: Executor, orgId: string, a: string, b: string) {
  if (await blockedBetween(db, orgId, a, b)) throw cantReach();
}

type Who = string | SQL | typeof schema.organizationMembers.userId;

/** True when `reader` didn't block `author` (an agent, as null, is never blocked). */
export const didNotBlockSql = (orgId: string, reader: Who, author: Who): SQL =>
  sql`not exists (select 1 from ${personBlocks} where ${personBlocks.orgId} = ${orgId}::uuid
    and ${personBlocks.blockerId} = ${reader} and ${personBlocks.blockedId} = ${author})`;

/** Of these people, the ones who didn't block `author`. */
export async function withoutBlockers(db: Executor, orgId: string, author: string, userIds: readonly string[]) {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({ id: personBlocks.blockerId })
    .from(personBlocks)
    .where(and(eq(personBlocks.orgId, orgId), eq(personBlocks.blockedId, author)));
  const blockers = new Set(rows.map((r) => r.id));
  return userIds.filter((id) => !blockers.has(id));
}

/** The people this person blocked here, the latest first. */
export async function listPersonBlocks(db: Executor, orgId: string, userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: personBlocks.blockedId })
    .from(personBlocks)
    .where(and(eq(personBlocks.orgId, orgId), eq(personBlocks.blockerId, userId)))
    .orderBy(sql`${personBlocks.createdAt} desc`);
  return rows.map((r) => r.id);
}

export async function blockPerson(db: Executor, orgId: string, userId: string, otherId: string) {
  if (userId === otherId) throw new ValidationError("You can't block yourself");
  if (!(await getMembership(db, otherId, orgId))) throw new NotFoundError("Person not found");
  await db.insert(personBlocks).values({ orgId, blockerId: userId, blockedId: otherId }).onConflictDoNothing();
}

export async function unblockPerson(db: Executor, orgId: string, userId: string, otherId: string) {
  await db
    .delete(personBlocks)
    .where(and(eq(personBlocks.orgId, orgId), eq(personBlocks.blockerId, userId), eq(personBlocks.blockedId, otherId)));
}
