import { and, type Database, eq, gt, schema } from "@agenteschat/db";
import { homeWidgetProof, safeEqual } from "../crypto";

const { sessions } = schema;

const PREFIX = "ahw_";

/**
 * The key a phone's Home Screen widget reads with (ADR 0307, addendum of 2026-12-30). The system wakes the widget with
 * the app closed, in a process of its own, which never gets the session: this key reads what `homeTeam` says and
 * nothing else. It is made of its session's id, so nothing is stored for it, and it ends with that session: a sign-out,
 * a new password, a revoked phone.
 */
export const homeWidgetKey = (masterSecret: string, sessionId: string) =>
  `${PREFIX}${sessionId}.${homeWidgetProof(masterSecret, sessionId)}`;

/** The session a key was made of, when it is one of this server's; says nothing of whether that session still stands. */
export function homeWidgetSession(masterSecret: string, key: string): string | null {
  const [, sessionId, proof] = /^ahw_([^.]{1,200})\.([\w-]{43})$/.exec(key) ?? [];
  return sessionId && proof && safeEqual(proof, homeWidgetProof(masterSecret, sessionId)) ? sessionId : null;
}

/** Whose session it is, while it stands. */
export async function homeWidgetReader(db: Database, sessionId: string, now = new Date()): Promise<string | null> {
  const [session] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, now)));
  return session?.userId ?? null;
}
