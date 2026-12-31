import { and, type Database, eq, inArray, isNotNull, isNull, like, ne, not, or, schema } from "@agenteschat/db";
import { getAgent } from "./agents";
import { namesLabel, namesOf } from "./approvals";
import { canTalkTo, speakerFor } from "./audience";
import {
  accountablePerson,
  actsForNobody,
  type RunAuthority,
  runAuthorityById,
  runChain,
  steeredByOthers,
  whoSteered,
} from "./authority";
import { isFor, isLimited, openTo } from "./connectors/audience";
import { exposedToolName } from "./connectors/catalog";
import {
  activeConnections,
  type ConnectorConnection,
  nativeToolPrefix,
  toolPrefixOfConnection,
} from "./connectors/connections";
import { auditLabel } from "./connectors/personal";
import { parseRepoRef } from "./git/hosts/refs";
import { firstTaskOf } from "./machine-tasks";
import { getMembership } from "./organizations";
import { routineCreatorOf } from "./requester";
import { isRightHandId, rightHandReader } from "./right-hand";
import { askedByRunOf } from "./runs";
import { outsideText } from "./tools/run-policy";
import type { ToolContext } from "./tools/types";
import { vaultPersonOfRun } from "./vault/access";

/**
 * Who decides an action in one person's own mailbox or connection: that person (ADR 0038, ADR 0099 addendum). In a
 * mailbox asked by them, admins may decide it too; asked by anyone else (or nobody), only they do: an action in their
 * name is theirs to approve. A connection's (`personal`) is theirs alone, and only they and who is in its
 * conversation list it. Once they left the workspace nobody could, so the usual rule (the agent's owner, admins)
 * applies.
 */
export async function ownerApprovers(
  db: Database,
  orgId: string,
  ownerId: string,
  requestedBy: string | null,
  personal = false,
) {
  const [member] = await db
    .select({ id: schema.organizationMembers.userId })
    .from(schema.organizationMembers)
    .where(and(eq(schema.organizationMembers.orgId, orgId), eq(schema.organizationMembers.userId, ownerId)));
  if (!member) return { ok: true as const, approvers: null };
  const own = requestedBy === ownerId;
  return {
    ok: true as const,
    approvers: {
      userIds: [ownerId],
      label: namesLabel(await namesOf(db, [ownerId])),
      requestedBy: own ? null : requestedBy,
      requesterDecides: false,
      ...(own && !personal ? {} : { required: true }),
      ...(personal ? { personal: true } : {}),
    },
  };
}

/**
 * The person a run answers for: who asked, else a routine's creator (as the gateway asks them), except where it acts for
 * nobody (`actsForNobody`).
 */
const personOfRun = (authority: RunAuthority | null) =>
  authority && !actsForNobody(authority) ? (accountablePerson(authority) ?? routineCreatorOf(authority)) : null;

type RunRef = Pick<ToolContext, "db" | "orgId" | "agentId" | "runId" | "bridge">;

/**
 * Who a person's own connection serves in a run (ADR 0099 addendum): the person a personal Vault item or skill serves
 * (`vaultPersonOfRun`): who asked, else a routine's creator, while an active member, and for the right hand only in
 * their own DM with it. Once someone else's words reached the run (`othersSpoke`) it serves nobody for the rest of it:
 * `joined` is then the person it served until that moment. `person` null: nobody.
 */
async function ownerOnlyUse(ctx: RunRef): Promise<{ person: string | null; joined: string | null }> {
  if (!ctx.runId) return { person: null, joined: null };
  const { personId } = await vaultPersonOfRun(ctx.db, { orgId: ctx.orgId, agentId: ctx.agentId, runId: ctx.runId });
  if (personId && (await othersSpoke(ctx.db, ctx.orgId, personId, ctx.runId)))
    return { person: null, joined: personId };
  return { person: personId, joined: null };
}

/**
 * Whether someone else's words reached a run of the chain `runId` is the end of (an agent passing an ask on to another
 * carries it): written into one of its runs, or an answer to a question one of them asked.
 */
export async function othersSpoke(db: Database, orgId: string, personId: string, runId: string) {
  const runIds = (await runChain(db, orgId, runId))?.runIds ?? [runId];
  if (await steeredByOthers(db, orgId, personId, runIds)) return true;
  const [answered] = await db
    .select({ id: schema.agentQuestions.id })
    .from(schema.agentQuestions)
    .where(
      and(
        eq(schema.agentQuestions.orgId, orgId),
        inArray(schema.agentQuestions.runId, runIds),
        ne(schema.agentQuestions.answeredByUserId, personId),
      ),
    )
    .limit(1);
  return Boolean(answered);
}

/** Why an app of the team isn't this run's to use, after its name. */
export const CLOSED_APP =
  "is only for some people of this workspace, and whoever this work is for, or someone who wrote into it, isn't one of them. Say so plainly, with nothing you may have read from it before; who manages connectors can change who it is for.";

const NOTHING_CLOSED: ReadonlyMap<string, ConnectorConnection> = new Map();

/**
 * The team connections a run may not use, by id: those for some people only (`connectors/audience.ts`) when one of the
 * people behind it isn't one of them. Behind it are the person it works for (as the Vault reads them,
 * `vaultPersonOfRun`: who asked, else a routine's creator, and for the right hand only in their own DM with it) and
 * whoever else wrote into it or answered a question of its; with nobody, every one of them is closed. A background task
 * is for whoever the run that started it was for (`askedByRunOf`). Reads nothing more than the cached connections while
 * all of them are for everyone.
 */
export async function closedToRun(ctx: RunRef): Promise<ReadonlyMap<string, ConnectorConnection>> {
  const limited = (await activeConnections(ctx.db, ctx.orgId)).filter(isLimited);
  if (limited.length === 0) return NOTHING_CLOSED;
  const runId = askedByRunOf(ctx);
  const people = runId ? await everyoneBehind({ ...ctx, runId }) : null;
  return new Map(limited.filter((c) => !people?.every((p) => isFor(c, p))).map((c) => [c.id, c]));
}

/** Everyone whose words a run works on, with their roles; null when that includes nobody or someone who left. */
async function everyoneBehind(run: { db: Database; orgId: string; agentId: string; runId: string }) {
  const { db, orgId } = run;
  const { personId } = await vaultPersonOfRun(db, run);
  if (!personId) return null;
  const runIds = (await runChain(db, orgId, run.runId))?.runIds ?? [run.runId];
  const [steered, answered] = await Promise.all([
    whoSteered(db, orgId, personId, runIds),
    db
      .selectDistinct({ by: schema.agentQuestions.answeredByUserId })
      .from(schema.agentQuestions)
      .where(
        and(
          eq(schema.agentQuestions.orgId, orgId),
          inArray(schema.agentQuestions.runId, runIds),
          isNotNull(schema.agentQuestions.answeredByUserId),
        ),
      ),
  ]);
  const ids = [...new Set([personId, ...steered, ...answered.map((a) => a.by)])];
  const people = await Promise.all(
    ids.map(async (userId) => {
      const membership = userId === null ? null : await getMembership(db, userId, orgId);
      return userId !== null && membership ? { userId, roleIds: membership.roleIds } : null;
    }),
  );
  return people.every((p) => p !== null) ? people : null;
}

/**
 * Whether a team connection is closed to what an agent does now, where nothing says which of its work does it (a git
 * command on its computer): closed unless all of its work of now may use it. That is its runs, its background tasks,
 * each for whoever the run that started it was for (it goes on after that run ends), and the code sessions being made
 * ready, for whoever opened them (their repository is cloned before any run).
 */
export async function closedToWorkingRuns(db: Database, agentId: string, connection: ConnectorConnection) {
  if (!isLimited(connection)) return false;
  const { orgId } = connection;
  const { agentRuns, codeSessions, machineTasks } = schema;
  const [runs, tasks, sessions] = await Promise.all([
    db
      .select({ runId: agentRuns.id })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.orgId, orgId),
          eq(agentRuns.agentId, agentId),
          inArray(agentRuns.status, ["running", "waiting_approval"]),
        ),
      ),
    db
      .select()
      .from(machineTasks)
      .where(
        and(
          eq(machineTasks.orgId, orgId),
          eq(machineTasks.agentId, agentId),
          isNull(machineTasks.endedAt),
          // One in our queue does nothing yet: it is on its computer once it was sent there to start.
          or(
            eq(machineTasks.status, "running"),
            and(eq(machineTasks.status, "queued"), isNull(machineTasks.startRequest)),
          ),
        ),
      ),
    db
      .select({ createdBy: codeSessions.createdBy, repo: codeSessions.repo })
      .from(codeSessions)
      .where(
        and(
          eq(codeSessions.orgId, orgId),
          eq(codeSessions.agentId, agentId),
          eq(codeSessions.worktreeState, "preparing"),
          isNull(codeSessions.archivedAt),
        ),
      ),
  ]);
  const runMay = async (runId: string) => !(await closedToRun({ db, orgId, agentId, runId })).has(connection.id);
  // A session of someone it isn't for never gets as far as the computer (`cloneOnMachine`): it closes nothing here.
  const cloning = sessions.filter((s) => parseRepoRef(s.repo)?.host === connection.connector);
  if (runs.length + tasks.length === 0) {
    const theirs = await Promise.all(cloning.map((s) => openTo(db, connection, s.createdBy)));
    return !theirs.includes(true);
  }
  const may = await Promise.all([
    ...runs.map((r) => runMay(r.runId)),
    ...tasks.map(async (task) => {
      const first = await firstTaskOf(db, task);
      return first.runId ? runMay(first.runId) : openTo(db, connection, first.requestedByUserId);
    }),
  ]);
  return may.includes(false);
}

/** What the model tells people when a call names a tool of an app that isn't for who is behind the run; else null. */
export async function closedAppNote(ctx: RunRef, toolName: string): Promise<string | null> {
  const app = [...(await closedToRun(ctx)).values()].find((c) =>
    [toolPrefixOfConnection(c), nativeToolPrefix(c)].some((p) => toolName.startsWith(exposedToolName(p, ""))),
  );
  return app ? `${app.label} ${CLOSED_APP}` : null;
}

/**
 * Whether what a run writes down to be asked again later is `personId`'s alone: they asked it, or set up the routine
 * behind it, and no one else's words reached it (`othersSpoke`, `outsideText`).
 */
export async function onlyTheirWords(run: Pick<ToolContext, "db" | "orgId" | "runId">, personId: string) {
  const authority = await runAuthorityById(run.db, run.orgId, run.runId);
  const person = authority.personId ?? (outsideText(authority) ? null : routineCreatorOf(authority));
  return person === personId && !(await othersSpoke(run.db, run.orgId, personId, run.runId));
}

export const ownerOnlyPerson = async (ctx: RunRef) => (await ownerOnlyUse(ctx)).person;

/**
 * What the model tells its person when a call names a tool of their own connection that this run lost because someone
 * else wrote into it; null when that isn't why the tool is missing.
 */
export async function personalLostNote(ctx: RunRef, toolName: string): Promise<string | null> {
  // Only a connection this agent holds: any other name gets the gateway's ordinary answer, and costs this read alone.
  const own = await ctx.db
    .selectDistinct({
      label: schema.connectorConnections.label,
      accountLabel: schema.connectorConnections.accountLabel,
      ownerUserId: schema.connectorConnections.ownerUserId,
      prefix: schema.connectorConnections.toolPrefix,
    })
    .from(schema.connectorConnections)
    .innerJoin(
      schema.agentScopes,
      and(
        eq(schema.agentScopes.connectionId, schema.connectorConnections.id),
        eq(schema.agentScopes.agentId, ctx.agentId),
        not(like(schema.agentScopes.scope, "deny:%")),
      ),
    )
    .where(
      and(
        eq(schema.connectorConnections.orgId, ctx.orgId),
        isNotNull(schema.connectorConnections.ownerUserId),
        isNull(schema.connectorConnections.revokedAt),
      ),
    );
  const named = own.filter((c) => toolName.startsWith(exposedToolName(c.prefix, "")));
  if (named.length === 0) return null;
  const { joined } = await ownerOnlyUse(ctx);
  const hit = named.find((c) => c.ownerUserId === joined);
  if (!hit) return null;
  return `${auditLabel(hit)} is the own connection of the person who asked you. It stopped being available in this run when someone else wrote into it, because it serves only its person's own requests. Tell them that plainly: they can ask again on their own after this reply. Do not use it, or anything you read from it, for anyone else.`;
}

/**
 * Whether the person behind a run may use one person's own thing through this agent. A mailbox (ADR 0038): its
 * owner, or someone the agent answers directly, as its owner gave it access for (a consultation by someone outside
 * its audience doesn't count); nobody behind the run (an agent's own work, a watch) widens nobody's reach, so it serves
 * as its grant says (`nobody: true`); the team's right hand, which everyone talks to, uses one only for its owner, in
 * their own DM with it (ADR 0137), and the team's only with `rightHandTeam`. A connection (`ownerOnly`): only its
 * owner (`ownerOnlyPerson`), as a personal Vault item or skill. The returned check takes the thing's owner; null is
 * the team's.
 */
export async function personalUseCheck(
  ctx: ToolContext,
  authority: RunAuthority | null,
  options: { nobody: boolean; rightHandTeam: boolean } | { ownerOnly: true },
): Promise<(ownerId: string | null) => boolean> {
  if ("ownerOnly" in options) {
    const person = await ownerOnlyPerson(ctx);
    return (ownerId) => !ownerId || ownerId === person;
  }
  if (await isRightHandId(ctx.db, ctx.orgId, ctx.agentId)) {
    const reader = await rightHandReader(ctx);
    return (ownerId) => (ownerId ? reader !== null && ownerId === reader : options.rightHandTeam);
  }
  const person = personOfRun(authority);
  if (!person) return (ownerId) => !ownerId || options.nobody;
  const agent = await getAgent(ctx.db, ctx.orgId, ctx.agentId);
  const direct = !!agent && canTalkTo(agent, person, await speakerFor(ctx.db, ctx.orgId, person));
  return (ownerId) => !ownerId || direct || ownerId === person;
}

/**
 * `personalUseCheck` for a routine, before any run: whether what its creator set up may hand its agent one person's own
 * connection (its events). Only a routine its owner set up, while they are a member.
 */
export async function creatorMayUse(db: Database, orgId: string, ownerId: string, creatorId: string | null) {
  return !!creatorId && creatorId === ownerId && !!(await getMembership(db, creatorId, orgId));
}
