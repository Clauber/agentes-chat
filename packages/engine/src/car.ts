import { and, eq, schema } from "@agenteschat/db";
import { markChannelRead } from "./dms";
import { markNotificationRead, type NotificationDeps, type NotificationSource } from "./notifications";
import { enqueuePush } from "./push";
import { markThreadRead } from "./threads";

const { notifications } = schema;

/** Kinds whose one notice stands for all that was said there until it is read (ADR 0071). */
const SHARED_NOTICE = new Set(["agent_reply", "thread_reply"]);

/**
 * Somebody heard a push in their car (ADR 0354), `messageId` its newest message, or answered it there: that far their
 * conversation is read, and no farther. A phone hears of the first answer alone until it is read, so what came after it
 * is told now, and the conversation is read once that is heard too.
 */
export async function heardInCar(
  deps: NotificationDeps,
  userId: string,
  { orgId, notificationId, messageId }: { orgId: string; notificationId: string; messageId: string },
): Promise<void> {
  const { db, pubsub } = deps;
  const [row] = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.orgId, orgId), eq(notifications.userId, userId), eq(notifications.id, notificationId)));
  // Read on another screen meanwhile, or gone with its message.
  if (!row || row.readAt || row.doneAt) return;
  const { threadId, dmId, messageId: newest } = row.source as NotificationSource;
  if (SHARED_NOTICE.has(row.kind) && newest && newest !== messageId) {
    // Under the name an answer's own push has (`notify`): to whoever asked from the car it went already.
    const key = `push.send:${row.id}:${row.updatedAt.getTime()}`;
    await enqueuePush(db, row, new Date(), undefined, key, messageId);
    return;
  }
  const at = new Date(row.updatedAt.getTime() + 1);
  if (threadId) await markThreadRead(deps, userId, orgId, threadId, at);
  else if (dmId) await markChannelRead(db, userId, orgId, dmId, at, pubsub);
  else await markNotificationRead(deps, userId, orgId, row.id, true);
}
