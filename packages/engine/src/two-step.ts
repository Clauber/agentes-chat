import { and, asc, type Database, type Executor, eq, isNotNull, like, lte, or, schema, sql } from "@agenteschat/db";
import { recordAudit } from "./audit";
import { caches } from "./cache";
import { emailLocale, queueEmail, type TwoStepChange } from "./email";
import { ConflictError, ForbiddenError } from "./errors";
import { requirePermission } from "./organizations";
import { withoutTrailingSlashes } from "./url-text";

const { organizationMembers, organizationSettings, twoFactors, users, verifications } = schema;

/**
 * Two-step sign-in (ADR 0352), apart from the codes: what the account's row says, who is told of a change, and the way
 * out for somebody who lost the app and the recovery codes. The codes and their encryption are Better Auth's
 * (apps/server two-step.ts).
 */

/** How long the second step stays on after somebody proved the password and the mailbox and said the rest is lost. */
export const TWO_STEP_OFF_DAYS = 7;
export const RECOVERY_CODES = 10;

export interface TwoStepDeps {
  db: Database;
  publicUrl: string;
  /** False on a server that sends no email: the audit log alone says it. */
  emailDelivers: boolean;
}

export async function twoStepRow(db: Executor, userId: string) {
  const [row] = await db.select().from(twoFactors).where(eq(twoFactors.userId, userId));
  return row ?? null;
}

/** Whether a sign-in to `userId` waits for a code now. */
export async function twoStepOn(db: Executor, userId: string, now = new Date()) {
  const row = await twoStepRow(db, userId);
  return row?.verified === true && !(row.offAt && row.offAt <= now);
}

/**
 * A change to `userId`'s second step, told: a line in each of their workspaces' audit logs, and an email to them (none
 * for `kept`, which leaves things as they were). `locked` changes nothing and wasn't them: the email alone.
 */
export async function tellTwoStep(
  tx: Executor,
  deps: Omit<TwoStepDeps, "db">,
  userId: string,
  change: TwoStepChange | "kept",
  facts: { left?: number; offAt?: Date; provider?: string } = {},
) {
  const memberships = await tx
    .select({ orgId: organizationMembers.orgId })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, userId))
    .orderBy(asc(organizationMembers.createdAt));
  for (const { orgId } of change === "locked" ? [] : memberships) {
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: userId },
      action: "auth.two_step",
      target: { type: "user", id: userId },
      details: { change, ...(facts.provider ? { provider: facts.provider } : {}) },
    });
  }
  if (!deps.emailDelivers || change === "kept") return;
  const [user] = await tx.select({ email: users.email, locale: users.locale }).from(users).where(eq(users.id, userId));
  if (!user) return;
  const base = withoutTrailingSlashes(deps.publicUrl);
  const first = memberships[0]?.orgId;
  await queueEmail(tx, {
    orgId: null,
    key: `two-step:${change}:${userId}:${Date.now()}`,
    to: [user.email],
    template: {
      kind: "two_step",
      locale: emailLocale(user.locale),
      change,
      email: user.email,
      ...(facts.left !== undefined ? { left: facts.left } : {}),
      ...(facts.provider ? { provider: facts.provider } : {}),
      ...(facts.offAt ? { offAt: facts.offAt.toISOString() } : {}),
      url: first ? `${base}/org/${first}/settings/account` : base,
    },
  });
}

/** The first right code: from here on a password asks for one. False when it was on already, or nothing was set up. */
export async function turnTwoStepOn(deps: TwoStepDeps, userId: string, backupCodes: string) {
  const on = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(twoFactors)
      .set({ verified: true, backupCodes, failedVerificationCount: 0, lockedUntil: null, offAt: null })
      .where(and(eq(twoFactors.userId, userId), eq(twoFactors.verified, false)))
      .returning({ id: twoFactors.id });
    if (!row) return false;
    await tx.update(users).set({ twoFactorEnabled: true, updatedAt: new Date() }).where(eq(users.id, userId));
    await tellTwoStep(tx, deps, userId, "on");
    return true;
  });
  // Kept sessions carry the person (`caches.sessions`).
  caches.sessions.clear();
  return on;
}

/** Off, whoever asked having proved it: the secret, the recovery codes and every remembered device go. */
export async function dropTwoStep(tx: Executor, userId: string) {
  const [row] = await tx.delete(twoFactors).where(eq(twoFactors.userId, userId)).returning({ id: twoFactors.id });
  await tx.update(users).set({ twoFactorEnabled: false, updatedAt: new Date() }).where(eq(users.id, userId));
  await forgetSecondSteps(tx, userId);
  return row !== undefined;
}

/**
 * Every "Remember this device" of `userId`, and every sign-in of theirs that waits for its code (Better Auth's rows): the
 * next one on each device takes the password of now and a code.
 */
export async function forgetSecondSteps(tx: Executor, userId: string) {
  await tx
    .delete(verifications)
    .where(
      and(
        eq(verifications.value, userId),
        or(like(verifications.identifier, "trust-device-%"), like(verifications.identifier, "2fa-%")),
      ),
    );
}

export async function turnTwoStepOff(deps: TwoStepDeps, userId: string) {
  await deps.db.transaction(async (tx) => {
    if (await dropTwoStep(tx, userId)) await tellTwoStep(tx, deps, userId, "off");
  });
  caches.sessions.clear();
}

/**
 * Whether `userId`'s second step was asked to go off and its day came (`askTwoStepOff`): it goes now. Looked at when
 * they sign in and when their account is read, so no job watches it.
 */
export async function twoStepWentOff(deps: TwoStepDeps, userId: string, now = new Date()) {
  const [due] = await deps.db
    .select({ id: twoFactors.id })
    .from(twoFactors)
    .where(and(eq(twoFactors.userId, userId), lte(twoFactors.offAt, now)));
  if (!due) return false;
  await turnTwoStepOff(deps, userId);
  return true;
}

/**
 * The way out for who lost the app and every recovery code, and the only one (ADR 0352): the password and the mailbox
 * proven, the second step goes off in `TWO_STEP_OFF_DAYS`, never sooner whoever asks. The account's address is told
 * and any device still signed in can keep it on. A second ask changes nothing.
 */
export async function askTwoStepOff(deps: TwoStepDeps, userId: string, now = new Date()) {
  return deps.db.transaction(async (tx) => {
    const offAt = new Date(now.getTime() + TWO_STEP_OFF_DAYS * 86_400_000);
    const [row] = await tx
      .update(twoFactors)
      .set({ offAt: sql`coalesce(${twoFactors.offAt}, ${offAt.toISOString()}::timestamptz)` })
      .where(eq(twoFactors.userId, userId))
      .returning({ offAt: twoFactors.offAt });
    if (row?.offAt?.getTime() === offAt.getTime()) await tellTwoStep(tx, deps, userId, "ending", { offAt });
    return row?.offAt ?? null;
  });
}

/** "Keep it on", or a right code at sign-in: whoever has the account still has it, so it doesn't go off. */
export async function keepTwoStep(deps: TwoStepDeps, userId: string) {
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(twoFactors)
      .set({ offAt: null })
      .where(and(eq(twoFactors.userId, userId), isNotNull(twoFactors.offAt)))
      .returning({ id: twoFactors.id });
    if (row) await tellTwoStep(tx, deps, userId, "kept");
  });
}

/** What the owner who asks everybody for it sees: whether they do, and how many people have none yet. */
export async function twoStepPolicy(db: Database, actorId: string, orgId: string) {
  if ((await requirePermission(db, actorId, orgId, "read")).role !== "owner")
    throw new ForbiddenError("Only an owner sees this");
  const [[settings], [people]] = await Promise.all([
    db
      .select({ required: organizationSettings.requireTwoStep })
      .from(organizationSettings)
      .where(eq(organizationSettings.orgId, orgId)),
    db
      .select({ missing: sql<number>`count(*)::int` })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(organizationMembers.orgId, orgId), eq(users.twoFactorEnabled, false))),
  ]);
  return { required: settings?.required ?? false, missing: people?.missing ?? 0 };
}

/**
 * An owner asks it of everybody in the workspace, or stops. The apps lead whoever has none to set it up when they next
 * open the workspace; nobody loses access (ADR 0352). The owner has it first: nobody asks what they don't do.
 */
export async function requireTwoStep(db: Database, actorId: string, orgId: string, on: boolean) {
  const before = await twoStepPolicy(db, actorId, orgId);
  if (before.required === on) return before;
  if (on) {
    const [me] = await db.select({ on: users.twoFactorEnabled }).from(users).where(eq(users.id, actorId));
    if (!me?.on) throw new ConflictError("Turn it on for your own account first", "two_step.yours_first");
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(organizationSettings)
      .values({ orgId, requireTwoStep: on })
      .onConflictDoUpdate({
        target: organizationSettings.orgId,
        set: { requireTwoStep: on, updatedAt: new Date() },
      });
    await recordAudit(tx, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "organization.two_step_required",
      target: { type: "organization", id: orgId },
      details: { on },
    });
  });
  return { ...before, required: on };
}
