import { AsyncLocalStorage } from "node:async_hooks";
import { and, type Executor, eq, isNotNull, schema } from "@agenteschat/db";
import { ForbiddenError } from "./errors";

/**
 * The person's yes to what they send from a phone going to AI companies (ADR 0346). A request of an app that asks for
 * it runs under `withSharingAsked`; there, what would hand an agent the person's words is refused with `ai.sharing`
 * until the account says yes. Everything else (the web, the desktop app, an app from before the question) runs outside
 * it and is never refused.
 */

const { channelMembers, users } = schema;

const asked = new AsyncLocalStorage<boolean>();

/** This request comes from an app that asks the person first. */
export const sharingAsked = () => asked.getStore() === true;

export const withSharingAsked = <T>(on: boolean, work: () => T): T => asked.run(on, work);

/** Saves the choice; the date is the yes's alone. */
export async function setAiSharing(db: Executor, userId: string, on: boolean) {
  await db
    .update(users)
    .set({ aiSharing: on, aiSharingAt: on ? new Date() : null })
    .where(eq(users.id, userId));
}

/** The person's yes, now. */
export async function sharesWithAi(db: Executor, userId: string): Promise<boolean> {
  const [account] = await db.select({ on: users.aiSharing }).from(users).where(eq(users.id, userId));
  return account?.on === true;
}

/**
 * Refuses (`ai.sharing`) what the person sends from an app that asks, while their account has no yes. With `at`,
 * only where an agent is in that conversation: one between people alone never asks.
 */
export async function requireAiSharing(db: Executor, userId: string, at?: { orgId: string; channelId: string }) {
  if (!sharingAsked()) return;
  if (at) {
    const [agent] = await db
      .select({ id: channelMembers.id })
      .from(channelMembers)
      .where(
        and(
          eq(channelMembers.orgId, at.orgId),
          eq(channelMembers.channelId, at.channelId),
          isNotNull(channelMembers.agentId),
        ),
      )
      .limit(1);
    if (!agent) return;
  }
  if (!(await sharesWithAi(db, userId))) throw new ForbiddenError("Allow sending to AI first", "ai.sharing");
}
