import { redactCommon } from "@agenteschat/adapters";
import {
  and,
  type Database,
  desc,
  type Executor,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  schema,
  sql,
} from "@agenteschat/db";
import { serverText } from "@agenteschat/i18n";
import { codingApps, reportsSteps } from "@agenteschat/providers/coding";
import { getAgent } from "../agents";
import { decides } from "../approvals";
import { recordAudit } from "../audit";
import { UUID } from "../authority";
import { caches } from "../cache";
import { requireChannelAccess } from "../channels";
import { sha256 } from "../crypto";
import { eligibleChannelAgents } from "../dispatch";
import { requireDmWriter } from "../dms";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { publishChannelEvent, publishMessageCreated } from "../events";
import { followThread } from "../follows";
import { cutText, plainWords } from "../format";
import { githubOpenTo } from "../git/audience";
import { ownTyped } from "../message-origin";
import {
  getMessage,
  holdsThreadSql,
  insertMessage,
  insertMessageWithRuns,
  isThreadArchived,
  type Message,
  markOpenedByReply,
  messageView,
  threadRoot,
} from "../messages";
import { can } from "../organizations";
import { enqueue } from "../outbox";
import { type AgentQuestionRow, QUESTION_TTL_MS } from "../questions";
import { endsWithSentinel } from "../reply-policy";
import { lineLocale, personBehindCall } from "../requester";
import { NOT_FOR_PEOPLE, SAY_NOW_MAX } from "../say-now";
import { redactCredentials, scrubSignIns } from "../tool-detail";
import type { ToolContext } from "../tools/types";
import { reportHome } from "../works";
import {
  type CodingAccess,
  type CodingDeps,
  type CodingTask,
  codingTargetLabel,
  type Destination,
  launchCodingMode,
  resolveCoding,
} from "./access";
import { mayMergePull, mergePull, readChecks } from "./github";
import { type CodingPlace, codingPlace, requireOpenRequest } from "./place";
import { allowsRequestedApp, codingRequest, codingRequestTexts } from "./project-request";
import { mayReferenceProject, projectName, requestedProject, resolveLaunch, resolveProject } from "./projects";
import {
  CodingLaunchRejected,
  type CodingModelQuestion,
  type CodingProject,
  CodingRefused,
  type CodingSession,
  CodingUnconfirmed,
  type PendingCodingLaunch,
} from "./provider";
import { awaitsChecks, sessionAppOf } from "./steps";
import { chosenT3Model, type T3Model } from "./t3-models";
import { visibleCodingTask } from "./visibility";

const { codingTasks: tasks } = schema;
export const CODING_POLL = "coding.poll";
const LEASE_MS = 3 * 60_000;
/** How long someone's own change waits for a read of the session to end. */
const READ_WAIT_MS = 10_000;
const DAY = 86_400_000;
const match = (orgId: string, id: string) => and(eq(tasks.orgId, orgId), eq(tasks.id, id));
const active = (state: CodingTask["state"]) => ["working", "waiting", "disconnected"].includes(state);
const watchesPull = (row: CodingTask) =>
  row.state === "completed" && (row.prState === "open" || row.session?.checkRetry);
const stateKey = {
  starting: "issues.work.starting",
  working: "presence.working",
  waiting: "presence.waiting",
  completed: "agentPage.activity.done",
  failed: "agentPage.activity.failed",
  stopped: "agentPage.activity.canceled",
  disconnected: "coding.disconnected",
};

function nextPoll(row: CodingTask) {
  const age = Date.now() - row.createdAt.getTime();
  if (row.state === "starting") return LEASE_MS + 1000;
  if (row.state === "working") return age < DAY ? 12_000 : 120_000;
  // A model choice resumes through the question card. Only guard against a lost pause.
  if (row.state === "waiting") return row.session ? 60_000 : QUESTION_TTL_MS + LEASE_MS;
  if (row.state === "disconnected" && age < 7 * DAY) return 120_000;
  if (watchesPull(row) && age < 14 * DAY) return row.ci === "pending" || row.session?.checkRetry ? 60_000 : 300_000;
  return null;
}

/** The card, the notice and the poll are committed together. A stale job can never revive a stopped turn. */
async function schedule(tx: Executor, row: CodingTask) {
  const delay = nextPoll(row);
  if (delay === null) return;
  await enqueue(tx, {
    orgId: row.orgId,
    kind: CODING_POLL,
    payload: { id: row.id, revision: row.revision },
    dedupeKey: `${CODING_POLL}:${row.id}:${row.revision}`,
    runAt: new Date(Date.now() + delay),
  });
}

async function findTask(db: Database, orgId: string, id: string) {
  if (!UUID.test(id)) return;
  const [task] = await db.select().from(tasks).where(match(orgId, id));
  return task;
}

/** In a waiting session only a question that can be answered through chat has text.
 * A protected or unrecognized request might be a form, so never infer approval from missing text. */
function waitingFor(
  state: CodingTask["state"],
  approval: boolean,
  question: boolean,
): "approval" | "answer" | "app" | null {
  if (state !== "waiting") return null;
  if (approval) return "approval";
  return question ? "answer" : "app";
}

/** Never put provider ids, cursors, account details or the agent's brief on the wire. */
export function codingView(row: CodingTask, canControl: boolean, targetLabel: string | null = null) {
  const { id, provider, title, project, state, session, prState, ci, updatedAt } = row;
  return {
    id,
    threadId: row.threadId,
    provider,
    title,
    project,
    targetLabel,
    branch: session?.branch ?? session?.prDetails?.branch ?? null,
    changes: session?.prDetails?.changes ?? null,
    state,
    waitingFor: waitingFor(state, !!session?.approvalRequired, !session || !!session.text),
    text: session?.text ?? null,
    url: session?.url ?? null,
    prUrl: session?.prUrl ?? null,
    prState,
    ci,
    canControl: canControl && !!session,
    updatedAt: updatedAt.toISOString(),
  };
}

/** What the apps' card and panel add to the task an agent reads. */
export function codingCard(
  row: CodingTask,
  options: { canControl: boolean; canMerge?: boolean; targetLabel?: string | null },
) {
  const view = codingView(row, options.canControl, options.targetLabel ?? null);
  return {
    ...view,
    app: sessionAppOf(row),
    canStop: view.canControl,
    kind: "task" as const,
    startedAt: row.createdAt.toISOString(),
    /** Whether the app reports each step. The others only say how the turn stands. */
    tracksSteps: reportsSteps(row.provider),
    canMerge: options.canMerge === true && row.prState === "open" && !active(row.state),
  };
}

export async function requireVisibleOrigin(db: Database, task: CodingTask) {
  const [visible] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(match(task.orgId, task.id), visibleCodingTask));
  if (!visible) throw new NotFoundError();
  if (task.threadId) {
    const root = await threadRoot(db, task.orgId, task.threadId);
    if (root?.channelId !== task.channelId) throw new NotFoundError();
  }
}

export async function currentAccess(deps: CodingDeps, task: CodingTask) {
  const { db } = deps;
  const { orgId, agentId, createdBy, channelId } = task;
  await requireVisibleOrigin(db, task);
  if (!createdBy) throw new ForbiddenError();
  const { channel, membership } = await requireChannelAccess(db, createdBy, orgId, channelId);
  if (!can(membership, "post")) throw new ForbiddenError();
  await requireDmWriter(db, orgId, membership, channel);
  const eligible = await eligibleChannelAgents(db, orgId, channelId, [agentId], {
    requesterUserId: createdBy,
    // The agent that passed the work on is in the conversation. This one needn't be.
    askedOnce: task.askedRootId ? [agentId] : [],
  });
  if (!eligible.length) throw new ForbiddenError();
  // Preferences affect new tasks only. Always recheck the grants of this exact
  // connection or computer, including when the preference was cleared or changed.
  return resolveCoding(deps, task, createdBy);
}

/** A revocation stops monitoring. A temporary database failure must still reach the job retry policy. */
async function accessOrDisconnect(deps: CodingDeps, task: CodingTask) {
  try {
    return await currentAccess(deps, task);
  } catch (error) {
    if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) throw error;
    await deps.db
      .update(tasks)
      .set({
        state: task.state === "waiting" && !task.session ? "stopped" : "disconnected",
        revision: task.revision + 1,
        leaseUntil: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          match(task.orgId, task.id),
          eq(tasks.revision, task.revision),
          task.leaseUntil ? eq(tasks.leaseUntil, task.leaseUntil) : isNull(tasks.leaseUntil),
        ),
      );
    return null;
  }
}

/** Direct controls are the requester's. A protected write still needs decision rights. Others ask the agent in chat. */
export async function readFor(db: Database, actorId: string, orgId: string, id: string) {
  const row = await findTask(db, orgId, id);
  if (!row) throw new NotFoundError();
  const { membership } = await requireChannelAccess(db, actorId, orgId, row.channelId);
  await requireVisibleOrigin(db, row);
  if (
    row.createdBy !== actorId ||
    !can(membership, "post") ||
    !row.session ||
    (row.threadId && (await isThreadArchived(db, orgId, row.threadId)))
  )
    return { row, canControl: false };
  const agent = await getAgent(db, orgId, row.agentId);
  const canControl =
    !!agent &&
    !agent.archivedAt &&
    (agent.approvalsLevel === "never" ||
      decides(
        { tool: "send_coding_message", ownerUserId: agent.ownerUserId, ownerRoleId: agent.ownerRoleId },
        actorId,
        membership,
        null,
      ));
  return { row, canControl };
}

export async function getCodingTask(
  deps: CodingDeps | Pick<CodingDeps, "db">,
  actorId: string,
  orgId: string,
  id: string,
) {
  const { row, canControl } = await readFor(deps.db, actorId, orgId, id);
  if (!canControl || !("connectors" in deps)) return codingCard(row, { canControl: false });
  // A read-only app has no controls. The chat may offer them only with current access.
  const allowed = !!(await currentAccess(deps, row).catch(() => null));
  return controlledCard(deps, actorId, row, allowed);
}

async function controlledCard(deps: CodingDeps, actorId: string, row: CodingTask, allowed: boolean) {
  if (!allowed) return codingCard(row, { canControl: false });
  const [targetLabel, canMerge] = await Promise.all([
    codingTargetLabel(deps.db, actorId, row),
    row.prState === "open" &&
      decidesMerge(deps.db, actorId, row).then((may) => may && mayMergePull(deps, row, actorId)),
  ]);
  return codingCard(row, { canControl: true, canMerge: canMerge === true, targetLabel });
}

/** Whoever could approve this agent's merge. An agent that never asks still leaves this button to them. */
async function decidesMerge(db: Database, actorId: string, row: CodingTask) {
  const [{ membership }, agent] = await Promise.all([
    requireChannelAccess(db, actorId, row.orgId, row.channelId),
    getAgent(db, row.orgId, row.agentId),
  ]);
  return (
    !!agent &&
    decides(
      { tool: "github_merge_pull_request", ownerUserId: agent.ownerUserId, ownerRoleId: agent.ownerRoleId },
      actorId,
      membership,
      null,
    )
  );
}

/** A person merges the session's pull request from its card, with the grants its agent has on GitHub. */
export async function mergeCodingTask(deps: CodingDeps, actorId: string, orgId: string, id: string) {
  const { row, canControl } = await readFor(deps.db, actorId, orgId, id);
  if (!canControl || !(await decidesMerge(deps.db, actorId, row))) throw new ForbiddenError();
  if (!(await githubOpenTo(deps.db, orgId, actorId)))
    throw new ForbiddenError("The team's GitHub isn't open to you", "connector.not_for_you");
  await currentAccess(deps, row);
  if (active(row.state) || !row.session?.prUrl) throw new ConflictError("There is no pull request to merge yet");
  // A person merges what they were shown: checks that turned red or started again since then stop it.
  const checks = await readChecks(deps, row, actorId, row.session.prUrl);
  if (checks?.prState !== "open" || checks.ci === "failed" || checks.ci === "pending")
    throw new ConflictError("The pull request changed. Check it before merging");
  const outcome = await mergePull(deps, row, actorId, checks.head);
  if (outcome === "refused") throw new ConflictError("GitHub didn't merge this pull request");
  await recordAudit(deps.db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "coding.merged",
    target: { type: "coding_task", id: row.id },
    channelId: row.channelId,
    details: { provider: row.provider, queued: outcome === "queued" },
  });
  const updated = await changeTask(deps, row, { action: "refresh" }, { type: "person", id: actorId });
  return { ...(await controlledCard(deps, actorId, updated, true)), queued: outcome === "queued" };
}

/** A read of its steps saw the session in another state than the card's. The usual refresh settles and announces it. */
export async function reconcileCodingTask(deps: CodingDeps, orgId: string, id: string, state: CodingTask["state"]) {
  const row = await findTask(deps.db, orgId, id);
  if (!row?.session || row.state === "starting") return;
  if (row.state === state && !awaitsChecks({ kind: "task", row })) return;
  if (row.leaseUntil && row.leaseUntil > new Date()) return;
  await changeTask(deps, row, { action: "refresh" }, { type: "agent", id: row.agentId });
}

function clean(text: string, limit: number) {
  return cutText(redactCommon(text.replaceAll("\0", "").trim()), limit);
}

/** A short public line of the agent's own. A missing or unsuitable line falls back to localized copy.
 * Never derive it from the coding brief or let it create a mention, a link or markup in chat. */
function acknowledgement(raw: string | undefined, prompt: string) {
  const text = raw?.replace(/\s+/gu, " ").trim();
  if (
    !text ||
    text.length > SAY_NOW_MAX ||
    !/\p{L}/u.test(text) ||
    /[@#*_~|[\]<>\\/\p{Cc}\p{Cf}]|^(?:[+-]|\d+[.)]) |\bwww\./iu.test(text) ||
    NOT_FOR_PEOPLE.test(text) ||
    endsWithSentinel(text) ||
    redactCredentials(text) !== text ||
    scrubSignIns(text, "").found ||
    plainWords(text) === plainWords(prompt)
  )
    return;
  return text;
}

type LaunchFailure = CodingLaunchRejected["reason"] | "unconfirmed";

/** Another task was started in this one's thread. */
async function sharesThread(tx: Executor, { id, orgId, channelId, threadId }: CodingTask) {
  if (!threadId) return false;
  const [other] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.orgId, orgId), eq(tasks.channelId, channelId), eq(tasks.threadId, threadId), ne(tasks.id, id)))
    .limit(1);
  return !!other;
}

async function announce(
  tx: Executor,
  row: CodingTask,
  cause: { before: CodingTask; launchFailure?: LaunchFailure | undefined } | { trigger: string; message?: string },
) {
  const { orgId, channelId, threadId, agentId, title, session, prState, ci, state } = row;
  // The run posts a native question for the requester. There is no remote session to open yet.
  if (state === "waiting" && !session) return;
  const before = "before" in cause ? cause.before : undefined;
  const started = !before;
  const changed = before?.state !== state || (state === "waiting" && before.session?.text !== session?.text);
  const pr =
    !!session?.prUrl && (prState !== before?.prState || session.prUrl !== before?.session?.prUrl || ci !== before?.ci);
  if (!started && !(changed && state !== "working") && !pr) return;
  const locale = await lineLocale(tx, orgId, row.createdBy, row.runId);
  const app = codingApps[row.provider].label;
  const launchFailure =
    state === "failed" && !session && "before" in cause ? (cause.launchFailure ?? "unconfirmed") : null;
  const stateText = launchFailure
    ? serverText(locale, `coding.launch.${launchFailure}`, { app })
    : serverText(locale, stateKey[state]);
  const detail =
    changed && (state === "waiting" || state === "completed" || state === "failed")
      ? session?.text || (state === "waiting" ? serverText(locale, "coding.openForDecision", { app }) : "")
      : "";
  // A dedicated thread already names its task. In a shared conversation, say which task is speaking.
  const root = !started && threadId ? await getMessage(tx, orgId, threadId) : null;
  const own = (root?.meta.codingTask as { id?: unknown } | undefined)?.id === row.id;
  const dedicated = own && !(await sharesThread(tx, row));
  const acknowledged = !threadId && "trigger" in cause;
  const status = [
    !dedicated && !launchFailure && app,
    !dedicated && title,
    (!dedicated || (changed && (!detail || state === "failed"))) && stateText,
    pr && prState && serverText(locale, `coding.pr.${prState}`),
    pr && ci && serverText(locale, `coding.ci.${ci}`),
  ]
    .filter(Boolean)
    .join(" · ");
  // Keep the full cleaned answer in history. An automatic update cannot @mention anyone or start another turn.
  const link = pr && session?.prUrl && !detail.includes(session.prUrl) && session.prUrl;
  const body = acknowledged
    ? (cause.message ?? serverText(locale, "coding.acknowledge"))
    : [...(dedicated ? [detail, status] : [status, detail]), link]
        .filter(Boolean)
        .join("\n")
        .replaceAll("@", "@\u200b");
  // A new thread can show the original request from the conversation while it remains visible.
  // Keep only a reference. Relayed text and a request in an existing discussion stay where they are.
  const request = acknowledged ? await getMessage(tx, orgId, cause.trigger) : null;
  const requestId =
    request &&
    request.channelId === channelId &&
    !request.threadId &&
    !request.deletedAt &&
    !request.meta.confidential &&
    request.authorUserId === row.createdBy &&
    ownTyped(request)
      ? request.id
      : undefined;
  return insertMessage(tx, {
    orgId,
    channelId,
    threadId,
    body,
    author: acknowledged
      ? { type: "agent", agentId, runId: row.runId, hop: 0 }
      : { type: "agent", agentId, runId: null, stretchId: null, hop: 0, forRunId: row.runId },
    meta: {
      readOutside: true,
      // The agent owns the thread. Each automatic update names its source independently
      // of the agent's current connection, even when the original card is off screen.
      ...(started
        ? { codingTask: { id: row.id, requestId, ...(acknowledged ? { acknowledged: true } : {}) } }
        : {
            codingUpdate: {
              id: row.id,
              provider: row.provider,
              ...(!detail || !session?.text ? { statusOnly: true } : {}),
            },
          }),
    },
  });
}

type Change = Pick<CodingTask, "state" | "session"> & Partial<Pick<CodingTask, "prState" | "ci">>;
async function settle(
  deps: CodingDeps,
  prev: CodingTask,
  { launchFailure, ...change }: Change & { launchFailure?: LaunchFailure },
  actor?: { type: "agent" | "person"; id: string; action: string },
  prompt?: string,
) {
  // The account, thread or channel can change while the provider is working.
  if (!(await accessOrDisconnect(deps, prev))) throw new ForbiddenError();
  const result = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(tasks)
      .set({ ...change, updatedAt: new Date(), revision: prev.revision + 1, leaseUntil: null })
      .where(
        and(
          match(prev.orgId, prev.id),
          eq(tasks.revision, prev.revision),
          prev.leaseUntil ? eq(tasks.leaseUntil, prev.leaseUntil) : isNull(tasks.leaseUntil),
        ),
      )
      .returning();
    if (!row) throw new ConflictError("The coding task changed");
    await schedule(tx, row);
    if (actor)
      await recordAudit(tx, {
        orgId: row.orgId,
        actor,
        action: actor.action,
        target: { type: "coding_task", id: row.id },
        channelId: row.channelId,
        details: { provider: row.provider, state: row.state },
      });
    // A card answer has already gone to the provider. Keep it in the transcript without waking
    // agents, mentioning people or answering a second question. A tool call already has a chat message.
    const reply =
      actor?.type === "person" && prompt && row.threadId && !(await isThreadArchived(tx, row.orgId, row.threadId))
        ? await insertMessageWithRuns(
            tx,
            {
              orgId: row.orgId,
              channelId: row.channelId,
              threadId: row.threadId,
              author: { type: "person", userId: actor.id },
              body: clean(prompt, 16_000).replaceAll("@", "@\u200b"),
              meta: { codingReply: { id: row.id } },
            },
            { startRuns: false, deliver: false, handled: true },
          )
        : null;
    return { row, reply, message: await announce(tx, row, { before: prev, launchFailure }) };
  });
  if (result.reply) {
    await publishMessageCreated(deps.pubsub, messageView(result.reply.message)).catch(() => {});
    if (result.reply.reopened && result.row.threadId)
      await publishChannelEvent(deps.pubsub, {
        type: "thread.updated",
        channelId: result.row.channelId,
        threadId: result.row.threadId,
        change: "reopened",
        state: "open",
      }).catch(() => {});
  }
  if (result.message) await publishMessageCreated(deps.pubsub, messageView(result.message)).catch(() => {});
  return result.row;
}

async function withChecks(deps: CodingDeps, row: CodingTask, remote: CodingSession, check: boolean): Promise<Change> {
  const session = { ...remote, ...(remote.text ? { text: clean(remote.text, 8000) } : {}) };
  const same = row.session?.prUrl === session.prUrl;
  session.prDetails = same ? row.session?.prDetails : undefined;
  const previous = same ? { prState: row.prState, ci: row.ci } : { prState: null, ci: null };
  if (!session.prUrl || (!check && same)) return { state: session.state, session, ...previous };
  try {
    const checks = await readChecks(deps, row, row.createdBy, session.prUrl);
    delete session.checkRetry;
    session.prDetails = checks?.prDetails;
    return { state: session.state, session, prState: checks?.prState ?? null, ci: checks?.ci ?? null };
  } catch {
    // Retry even when the very first lookup failed, without showing a stale green build.
    return { state: session.state, session: { ...session, checkRetry: true }, prState: previous.prState, ci: null };
  }
}

interface ProjectChoice {
  projectId?: string;
  project?: string;
}

/** The project a launch works in, from the app's live list and the person's own words. */
async function launchProject(
  ctx: ToolContext,
  dest: Destination,
  access: CodingAccess,
  input: ProjectChoice,
): Promise<CodingProject> {
  const request = await codingRequestTexts(ctx);
  if (!allowsRequestedApp(request, dest.provider))
    throw new ValidationError(
      "This coding app conflicts with the person's request. Ask before changing apps. No task started.",
    );
  const projects = await access.provider.projects({ forLaunch: true }).catch((error) => {
    if (error instanceof ValidationError) throw error;
    return null;
  });
  if (!projects) throw new ValidationError("Couldn't list projects. Check the connection and access. No task started.");
  const selected = resolveLaunch(projects, { ...input, defaultProjectId: dest.projectId }, request);
  if (selected.status === "matched") return selected.project;
  const reason = {
    empty: "This destination has no accessible projects.",
    choose: "There is more than one project.",
    ambiguous: "Several projects match the request.",
    stale_default: "The saved project is no longer available.",
    missing: "The requested project isn't available here.",
    mismatch: "The chosen project does not match the request.",
  }[selected.status];
  throw new ValidationError(
    `${reason} No task started. Check coding_projects, then ask_user if needed. Never substitute another project.`,
  );
}

/** Throws what stops a launch, before a person is asked to approve it. */
export async function checkLaunch(
  deps: CodingDeps,
  ctx: ToolContext,
  dest: Destination,
  access: CodingAccess,
  input: ProjectChoice & { separate: boolean },
) {
  const place = await codingPlace(ctx);
  await requireOpenRequest(deps.db, ctx.orgId, place);
  // Whoever approved it saw what it opens, and the launch checks its project once more.
  if (ctx.approved) return;
  const here = input.separate ? [] : await sessionsInThread(deps.db, ctx, place);
  if (here.length)
    throw new ValidationError(
      `This thread already has coding sessions, newest first: ${JSON.stringify(here)}. What the person asks of one goes to it: yours with send_coding_message and its id, another agent's through that agent. If their words don't say which, it is the newest. For new work, about none of these, call start_coding_task again with separate: true. No task started.`,
    );
  if (access.asks("start") && mayListProjects(ctx, access, "start")) await launchProject(ctx, dest, access, input);
}

/** Listing a computer's projects runs a command there, which can need the same approval as the call itself. */
const mayListProjects = (ctx: ToolContext, access: CodingAccess, op: "start" | "send") =>
  !!access.mcp || !!ctx.approved || !access.asks(op);

export async function startCodingTask(
  deps: CodingDeps,
  ctx: ToolContext,
  dest: Destination,
  access: CodingAccess,
  input: ProjectChoice & { title: string; prompt: string; message?: string },
): Promise<{
  row: CodingTask;
  posted?: { messageId: string; text: string };
  error?: string;
  modelQuestion?: CodingModelQuestion;
}> {
  const { orgId, agentId, runId } = ctx;
  const createdBy = await personBehindCall(ctx);
  if (!createdBy || !UUID.test(runId) || ctx.confidential || ctx.background || ctx.codeSession)
    throw new ForbiddenError();
  const place = await codingPlace(ctx);
  const { channelId, threadId: existingThread, askedRunId, askedRootId } = place;
  const { channel, membership } = await requireChannelAccess(deps.db, createdBy, orgId, channelId);
  if (!can(membership, "post")) throw new ForbiddenError();
  await requireDmWriter(deps.db, orgId, membership, channel);
  if (existingThread) {
    if (await isThreadArchived(deps.db, orgId, existingThread)) throw new ForbiddenError();
    const root = await threadRoot(deps.db, orgId, existingThread);
    if (root?.channelId !== channelId) throw new NotFoundError();
  }
  // Recheck the live list after approval, before writing a task, opening a thread or touching a checkout.
  const project = await launchProject(ctx, dest, access, input);
  const asked = await codingRequest(ctx, createdBy);
  // A model retry can get a new tool use id even though it is the same request in the same run.
  const requestKey = sha256(JSON.stringify([dest.provider, dest.targetId, project.id, input.prompt]));
  const result = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(tasks)
      .values({
        orgId,
        agentId,
        channelId,
        threadId: existingThread,
        createdBy,
        runId,
        askedRunId,
        askedRootId,
        requestKey,
        title: clean(input.title, 120),
        project: clean(projectName(project), 200),
        projectId: project.id,
        targetId: dest.targetId,
        provider: dest.provider,
        leaseUntil: new Date(Date.now() + LEASE_MS),
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      const [existing] = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.orgId, orgId), eq(tasks.runId, runId), eq(tasks.requestKey, requestKey)));
      if (!existing) throw new ConflictError("This request changed");
      return { row: existing, message: null, opens: false };
    }
    await schedule(tx, row);
    await recordAudit(tx, {
      orgId,
      actor: { type: "agent", id: agentId },
      action: "coding.started",
      target: { type: "coding_task", id: row.id },
      runId,
      channelId,
      onBehalfOfUserId: createdBy,
      details: { provider: dest.provider },
    });
    const message = await announce(tx, row, {
      trigger: asked?.id ?? ctx.triggerMessageId,
      message: acknowledgement(input.message, input.prompt),
    });
    if (!message || message.meta.confidential) throw new ForbiddenError();
    await requireOpenRequest(tx, orgId, place);
    // A root per task, even when a single request launches several jobs. If the person asked
    // inside a thread, stay there. The root, title, follow and task binding commit together.
    if (!existingThread) {
      await tx.insert(schema.threads).values({
        orgId,
        channelId,
        rootMessageId: message.id,
        title: row.title,
        createdBy,
        openedByReplyAt: message.createdAt,
      });
      await tx.update(tasks).set({ threadId: message.id }).where(match(orgId, row.id));
    }
    const threadId = existingThread ?? message.id;
    // Under a request of the main conversation, its card may be the first reply: the channel then shows one line.
    const opens = !existingThread || (place.fromMain && (await markOpenedByReply(tx, message, createdBy)));
    await followThread(tx, orgId, channelId, threadId, [createdBy]);
    return { row: { ...row, threadId }, message, opens };
  });
  const { row, message, opens } = result;
  if (!message) return { row };
  caches.codingSessionsHere.delete(`${orgId}:${channelId}`);
  await publishMessageCreated(deps.pubsub, messageView(message)).catch(() => {});
  if (opens)
    await publishChannelEvent(deps.pubsub, {
      type: "thread.updated",
      channelId,
      threadId: existingThread ?? message.id,
      change: "created",
    }).catch(() => {});
  // Another agent that asked on their behalf still waits for an answer. Work it handed over is reported right there.
  const told = !existingThread && (!askedRootId || (await reportHome(deps.db, { id: runId, orgId })) !== null);
  const pending: PendingCodingLaunch = {
    taskId: row.id,
    prompt: input.prompt,
    approved: ctx.approved === true,
    ...(told && { posted: { messageId: message.id, text: message.body } }),
  };
  const opened = await launch(deps, row, project, pending);
  return { ...opened, ...(pending.posted && opened.row.state === "working" && { posted: pending.posted }) };
}

async function launch(
  deps: CodingDeps,
  row: CodingTask,
  project: CodingProject,
  pending: PendingCodingLaunch,
  modelSelection?: T3Model,
) {
  const fresh = await accessOrDisconnect(deps, row);
  if (!fresh) throw new ForbiddenError();
  // Read at each launch, a resumed one too: a mode narrowed since the request applies at once (ADR 0320 addendum).
  const mode = await launchCodingMode(deps.db, row);
  let session: CodingSession;
  try {
    session = await fresh.provider.start({
      mode,
      requestId: row.id,
      title: row.title,
      projectId: project.id,
      project,
      prompt: pending.prompt,
      ...(modelSelection && { modelSelection }),
    });
  } catch (error) {
    const launchFailure = error instanceof CodingLaunchRejected ? error.reason : "unconfirmed";
    // T3 alone knows whether an environment default applies. This exact refusal precedes thread creation.
    if (row.provider === "t3" && launchFailure === "missingModel" && !modelSelection && row.createdBy) {
      const choices = await fresh.listModels?.(undefined, mode).catch(() => []);
      const locale = await lineLocale(deps.db, row.orgId, row.createdBy, row.runId);
      return {
        row: await settle(deps, row, { state: "waiting", session: null }),
        modelQuestion: {
          kind: "coding" as const,
          text: serverText(locale, "coding.launch.chooseModel", {
            project: cutText(row.project, 80).replaceAll("@", "@\u200b"),
          }),
          choices: choices?.length ? choices.slice(0, 4) : null,
          requestedForUserId: row.createdBy,
          launch: pending,
        },
      };
    }
    return {
      row: await settle(deps, row, { state: "failed", session: null, launchFailure }),
      error: serverText("en", `coding.launch.${launchFailure}`, { app: codingApps[row.provider].label }),
    };
  }
  return { row: await settle(deps, row, await withChecks(deps, row, session, true)) };
}

/** A missing default was a definite refusal. Resume only this request, once, with the requester's selection. */
export async function resumeCodingLaunch(
  deps: CodingDeps,
  ctx: ToolContext,
  pending: PendingCodingLaunch,
  question: AgentQuestionRow | undefined,
  mayLaunch: (connectionId: string) => boolean,
) {
  const refused = {
    content: "This coding request cannot be resumed. Check its status. Do not retry or choose a model for the person.",
    isError: true,
  };
  const row = await findTask(deps.db, ctx.orgId, pending.taskId);
  if (
    row?.provider !== "t3" ||
    row.runId !== ctx.runId ||
    row.agentId !== ctx.agentId ||
    (!row.askedRootId && row.channelId !== ctx.channelId) ||
    !row.createdBy ||
    row.state !== "waiting" ||
    row.session ||
    row.requestKey !== sha256(JSON.stringify([row.provider, row.targetId, row.projectId, pending.prompt]))
  )
    return refused;
  const access = await accessOrDisconnect(deps, row);
  if (!access) return refused;
  const stop = async (reason = "The project or access changed.") => {
    await settle(deps, row, { state: "stopped", session: null });
    return { content: `No session started. ${reason} Do not retry or choose a model for the person.`, isError: true };
  };
  if (question?.status !== "answered" || !question.answer) return stop("The model question closed without a choice.");
  if (
    ctx.confidential ||
    ctx.background ||
    ctx.codeSession ||
    ctx.signal?.aborted ||
    question.orgId !== row.orgId ||
    question.runId !== row.runId ||
    question.toolUseId !== ctx.toolUseId ||
    question.requestedForUserId !== row.createdBy ||
    question.agentId !== row.agentId ||
    question.answeredByUserId !== row.createdBy ||
    !mayLaunch(row.targetId) ||
    (await personBehindCall(ctx)) !== row.createdBy ||
    (row.threadId && (await isThreadArchived(deps.db, row.orgId, row.threadId)))
  )
    return stop();
  const mode = await launchCodingMode(deps.db, row);
  const { listModels } = access;
  const model = await chosenT3Model(
    question.answer.trim(),
    question.choices,
    listModels && ((search?: string) => listModels(search, mode)),
  );
  if (!model) return stop("The model is unavailable or ambiguous. An exact provider/model is needed.");
  const projects = await access.provider.projects().catch(() => []);
  const project = projects.find((p) => p.id === row.projectId);
  if (!project || ctx.signal?.aborted) return stop();
  const requesterId = row.createdBy;
  // Consume the pause before writing to T3. A lost response may only time out, never repeat the launch.
  const claimed = await deps.db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(tasks)
      .set({
        state: "starting",
        leaseUntil: new Date(Date.now() + LEASE_MS),
        revision: row.revision + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          match(row.orgId, row.id),
          eq(tasks.revision, row.revision),
          eq(tasks.state, "waiting"),
          isNull(tasks.session),
        ),
      )
      .returning();
    if (claimed) {
      await schedule(tx, claimed);
      await recordAudit(tx, {
        orgId: row.orgId,
        actor: { type: "person", id: requesterId },
        action: "coding.model_selected",
        target: { type: "coding_task", id: row.id },
        runId: row.runId,
        channelId: row.channelId,
        details: { provider: row.provider },
      });
    }
    return claimed;
  });
  if (!claimed) return refused;
  const opened = await launch(deps, claimed, project, pending, model).catch((error: unknown) => {
    // The destination or the person can lose access while T3 is answering.
    if (error instanceof ForbiddenError || error instanceof NotFoundError || error instanceof ConflictError)
      return null;
    throw error;
  });
  if (!opened) return refused;
  const note = await openedElsewhere(deps.db, opened.row);
  return {
    content: JSON.stringify({
      id: row.id,
      state: opened.row.state,
      error: opened.error,
      ...(pending.posted && opened.row.state === "working" && { acknowledged: true }),
      ...(note && { note }),
    }),
    isError: opened.row.state !== "working",
  };
}

export type CodingAction = { action: "stop" | "refresh" } | { action: "send"; prompt: string };

async function claim(db: Database, task: CodingTask) {
  const [claimed] = await db
    .update(tasks)
    .set({ leaseUntil: new Date(Date.now() + LEASE_MS) })
    .where(
      and(
        match(task.orgId, task.id),
        eq(tasks.revision, task.revision),
        or(isNull(tasks.leaseUntil), lt(tasks.leaseUntil, new Date())),
      ),
    )
    .returning();
  if (!claimed) throw new ConflictError("The coding task is being updated");
  return claimed;
}

/** The task once a read in flight ended. A working session is read every few seconds, and nobody should fail on that. */
async function afterRead(db: Database, task: CodingTask) {
  for (const until = Date.now() + READ_WAIT_MS; ; await Bun.sleep(200)) {
    const row = (await findTask(db, task.orgId, task.id)) ?? task;
    if (!row.leaseUntil || row.leaseUntil <= new Date() || Date.now() >= until) return row;
  }
}

/** A poll brings the access it checked. Anyone else's is checked after the wait, which is long enough to lose it. */
async function changeTask(
  deps: CodingDeps,
  found: CodingTask,
  input: CodingAction,
  actor: { type: "agent" | "person"; id: string },
  poll?: CodingAccess,
) {
  const task = poll ? found : await afterRead(deps.db, found);
  const { provider } = poll ?? (await currentAccess(deps, task));
  const prior = task.session;
  if (input.action === "send" && input.prompt.includes("\0")) throw new ValidationError("Invalid coding message");
  if (!prior || task.state === "starting") throw new ConflictError("There is no remote session");
  if (input.action === "stop" && !active(task.state)) throw new ConflictError("This turn already ended");
  if (input.action === "send" && (task.state === "disconnected" || (task.state === "waiting" && !prior.text)))
    throw new ConflictError("Check the session in the coding app first");
  if (!poll && task.threadId && (await isThreadArchived(deps.db, task.orgId, task.threadId)))
    throw new ForbiddenError();
  const row = await claim(deps.db, task);
  let session: CodingSession;
  try {
    if (input.action === "send") session = await provider.send(prior, input.prompt, Bun.randomUUIDv7());
    else if (input.action === "stop") session = await provider.stop(prior);
    else session = poll && task.state === "completed" ? prior : await provider.read(prior);
  } catch (error) {
    if (error instanceof CodingRefused) {
      // The session is where it was. Free the task for whoever asks next, with nothing to announce.
      await settle(deps, row, { state: task.state, session: prior });
      throw error;
    }
    // A lost acknowledgement is ambiguous. Reconcile with reads only. Never resend a command in the worker.
    const saved = await settle(deps, row, { state: "disconnected", session: prior });
    if (input.action !== "refresh") throw new CodingUnconfirmed();
    return saved;
  }
  const check = !poll || session.state === "completed" || row.revision % 5 === 0;
  const change = await withChecks(deps, row, session, check);
  return settle(
    deps,
    row,
    change,
    input.action === "refresh"
      ? undefined
      : { ...actor, action: input.action === "send" ? "coding.sent" : "coding.stopped" },
    actor.type === "person" && input.action === "send" ? input.prompt : undefined,
  );
}

export async function controlCodingTask(
  deps: CodingDeps,
  actorId: string,
  orgId: string,
  id: string,
  input: CodingAction,
) {
  const { row, canControl } = await readFor(deps.db, actorId, orgId, id);
  if (!canControl) throw new ForbiddenError();
  const updated = await changeTask(deps, row, input, { type: "person", id: actorId });
  return controlledCard(deps, actorId, updated, true);
}

export async function pollCodingTask(deps: CodingDeps, orgId: string, id: string, revision: number) {
  const row = await findTask(deps.db, orgId, id);
  if (!row || row.revision !== revision) return;
  if (row.leaseUntil && row.leaseUntil > new Date()) throw new ConflictError("The coding task is being updated");
  if (row.state === "starting") {
    const abandoned = await claim(deps.db, row);
    await settle(deps, abandoned, { state: "failed", session: null });
    return;
  }
  if (row.state === "waiting" && !row.session && Date.now() - row.updatedAt.getTime() >= QUESTION_TTL_MS) {
    await settle(deps, row, { state: "stopped", session: null });
    return;
  }
  if (!row.session || (!active(row.state) && !watchesPull(row))) return;
  const access = await accessOrDisconnect(deps, row);
  if (!access) return;
  await changeTask(deps, row, { action: "refresh" }, { type: "agent", id: row.agentId }, access);
}

/** An agent brings a task's own requester's words to it, with what they could do on its card. */
export async function sendToCodingTask(
  deps: CodingDeps,
  personId: string,
  { orgId, agentId }: Pick<ToolContext, "orgId" | "agentId">,
  id: string,
  prompt: string,
) {
  const { row, canControl } = await readFor(deps.db, personId, orgId, id);
  if (!canControl) throw new ForbiddenError();
  await changeTask(deps, row, { action: "send", prompt }, { type: "agent", id: agentId });
}

type Chat = Pick<ToolContext, "db" | "agentId" | "orgId" | "runId" | "channelId" | "threadRootId" | "triggerMessageId">;

/** Replies to a top-level card, its update or its original request belong to that task too. */
async function inConversation(db: Database, orgId: string, { channelId, threadId, fromMain }: CodingPlace) {
  const here = and(eq(tasks.orgId, orgId), eq(tasks.channelId, channelId));
  const { agentRuns } = schema;
  const requests = db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.orgId, orgId),
        eq(agentRuns.channelId, channelId),
        eq(agentRuns.threadRootId, agentRuns.triggerMessageId),
        threadId && !fromMain ? eq(agentRuns.triggerMessageId, threadId) : undefined,
      ),
    );
  // Asked in the main conversation, a session has a thread of its own, or the one under its request (ADR 0214).
  if (!threadId || fromMain)
    return and(
      here,
      or(
        isNull(tasks.threadId),
        inArray(tasks.runId, requests),
        inArray(tasks.askedRunId, requests),
        ne(tasks.askedRootId, tasks.threadId),
      ),
    );
  const root = await getMessage(db, orgId, threadId);
  const id = root && root.channelId === channelId ? taskOnCard(root) : undefined;
  const card = id ? and(isNull(tasks.threadId), eq(tasks.id, id)) : undefined;
  return and(
    here,
    or(eq(tasks.threadId, threadId), card, inArray(tasks.runId, requests), eq(tasks.askedRootId, threadId)),
  );
}

/** The task a card or an update of the app is about. */
function taskOnCard(message: Message) {
  if (message.authorType !== "agent" || message.deletedAt) return;
  const { id } = (message.meta.codingTask ?? message.meta.codingUpdate ?? {}) as { id?: unknown };
  return typeof id === "string" && UUID.test(id) ? id : undefined;
}

const onTarget = (dest: Destination) => and(eq(tasks.provider, dest.provider), eq(tasks.targetId, dest.targetId));

/** An agent another one asked is told of its own sessions only: it isn't in the conversation it opens them in. */
const mayHear = (ctx: Chat, place: CodingPlace) => (place.askedRootId ? eq(tasks.agentId, ctx.agentId) : undefined);

/** A task as an agent in its conversation finds it. */
async function taskHere(deps: CodingDeps, ctx: ToolContext, dest: Destination, id: string) {
  if (!UUID.test(id)) throw new NotFoundError();
  const { agents } = schema;
  const place = await codingPlace(ctx);
  const [found] = await deps.db
    .select({ row: tasks, handle: agents.handle })
    .from(tasks)
    .innerJoin(agents, and(eq(agents.orgId, tasks.orgId), eq(agents.id, tasks.agentId)))
    .where(
      and(
        eq(tasks.id, id),
        or(ne(tasks.agentId, ctx.agentId), onTarget(dest)),
        mayHear(ctx, place),
        await inConversation(deps.db, ctx.orgId, place),
      ),
    );
  if (!found) throw new NotFoundError("No coding task with this id in this conversation");
  await requireVisibleOrigin(deps.db, found.row);
  return found;
}

/** The same task, once this agent may change it for the person behind the call. Throws what stops it. */
export async function taskToChange(
  deps: CodingDeps,
  ctx: ToolContext,
  dest: Destination,
  id: string,
  action: "send" | "stop",
) {
  const { row, handle } = await taskHere(deps, ctx, dest, id);
  if (row.agentId !== ctx.agentId)
    throw new ForbiddenError(`This session is @${handle}'s. Pass the request on to that agent. Nothing changed.`);
  if (!row.createdBy || (await personBehindCall(ctx)) !== row.createdBy)
    throw new ForbiddenError(
      "Only the person who asked for this session can send it changes or stop it. Nothing changed.",
    );
  const missing = unopened(row);
  if (missing) throw new ValidationError(missing);
  const access = await currentAccess(deps, row);
  if (action === "send") {
    const texts = await codingRequestTexts(ctx);
    const separate =
      "The person's words name another app or project than this session's. If they want new work, start it with start_coding_task and separate: true. Nothing sent.";
    if (!allowsRequestedApp(texts, row.provider)) throw new ValidationError(separate);
    if (mayReferenceProject(texts) && mayListProjects(ctx, access, action)) {
      const projects = await access.provider.projects().catch(() => null);
      if (!projects) throw new ValidationError("Couldn't verify the project. Nothing sent. Check the connection.");
      // Resolve the full title against the live list. "Store Admin" must never be shortened to "Store".
      const project = requestedProject(
        texts,
        projects,
        projects.find((p) => p.id === row.projectId),
      );
      if (
        project !== undefined &&
        project !== row.project &&
        resolveProject(projects, { project, projectId: row.projectId }).status !== "matched"
      )
        throw new ValidationError(separate);
    }
  }
  return row;
}

export async function taskFromChat(
  deps: CodingDeps,
  ctx: ToolContext,
  dest: Destination,
  id: string,
  input?: { action: "send"; prompt: string } | { action: "stop" },
) {
  if (!input) return (await taskHere(deps, ctx, dest, id)).row;
  const row = await taskToChange(deps, ctx, dest, id, input.action);
  return changeTask(deps, row, input, { type: "agent", id: ctx.agentId });
}

/** What an agent that opened a session for another one's request still has to say. Null when it was asked directly. */
export async function openedElsewhere(db: Database, row: CodingTask) {
  if (!row.askedRootId || !row.session) return null;
  const rest = (await reportHome(db, { id: row.runId, orgId: row.orgId }))
    ? "Your report goes there too: leave out what the card already says."
    : "Tell the agent that asked you only that it is open, so nobody repeats it.";
  return `It opened in the conversation where the person asked, with a card of yours. Its questions, results and updates reach them there by themselves. ${rest}`;
}

/** Why a task has no session to write to. Null once its app confirmed one. */
export function unopened({ session, state }: CodingTask) {
  if (session) return null;
  if (state === "starting") return "This session is still opening. What it says arrives in its thread by itself.";
  if (state === "waiting") return "This session waits for the person to choose a model on its question.";
  return "The app never confirmed this session, so nothing can be sent to it. If the person still wants the work, start it again with start_coding_task.";
}

/** The sessions of a conversation, newest first, as an agent there reads them. */
async function sessionsHere(db: Database, ctx: Chat, where: SQL | undefined) {
  const { agents } = schema;
  const [rows, person] = await Promise.all([
    db
      .select({ task: tasks, handle: agents.handle })
      .from(tasks)
      .innerJoin(agents, and(eq(agents.orgId, tasks.orgId), eq(agents.id, tasks.agentId)))
      .where(and(where, visibleCodingTask))
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
      .limit(10),
    personBehindCall(ctx),
  ]);
  return rows.map(({ task, handle }) => ({
    id: task.id,
    title: task.title,
    project: task.project,
    app: codingApps[task.provider].label,
    state: unopened(task) && !["starting", "waiting"].includes(task.state) ? "never_opened" : task.state,
    startedAt: task.createdAt.toISOString(),
    ...(task.agentId !== ctx.agentId && { agent: `@${handle}` }),
    ...(task.createdBy !== person && { askedByAnotherPerson: true }),
  }));
}

export async function codingTasksHere(db: Database, ctx: Chat, dest: Destination) {
  const place = await codingPlace(ctx);
  const theirs = or(ne(tasks.agentId, ctx.agentId), onTarget(dest));
  return sessionsHere(db, ctx, and(theirs, mayHear(ctx, place), await inConversation(db, ctx.orgId, place)));
}

/** The sessions a start in a thread could be mistaken for: this agent's, or the one the thread was opened for. */
async function sessionsInThread(db: Database, ctx: Chat, place: CodingPlace) {
  // A new request of the main conversation is new work, also where it is answered in a thread.
  if (!place.threadId || place.fromMain) return [];
  const root = await getMessage(db, ctx.orgId, place.threadId);
  const id = root && taskOnCard(root);
  return sessionsHere(
    db,
    ctx,
    and(
      or(eq(tasks.agentId, ctx.agentId), id ? eq(tasks.id, id) : undefined),
      mayHear(ctx, place),
      // One request may open several. A launch that never opened leaves nothing to go on with.
      ne(tasks.runId, ctx.runId),
      or(isNotNull(tasks.session), inArray(tasks.state, ["starting", "waiting"])),
      await inConversation(db, ctx.orgId, place),
    ),
  );
}

/** A conversation can list recent and active tasks independently of which messages are loaded. Controls are checked on each task. */
export async function channelCodingTasks(db: Database, actorId: string, orgId: string, channelId: string) {
  await requireChannelAccess(db, actorId, orgId, channelId);
  const now = Date.now();
  const running = inArray(tasks.state, ["starting", "working", "waiting", "disconnected"]);
  const open = and(eq(tasks.state, "completed"), eq(tasks.prState, "open"));
  const { threads, messages } = schema;
  const rows = await db
    .select({
      id: tasks.id,
      agentId: tasks.agentId,
      threadId: tasks.threadId,
      threadState: threads.state,
      state: tasks.state,
      // The list never needs to fetch the full session, credentials or the body of a question.
      approval: sql<boolean>`coalesce(${tasks.session}->>'approvalRequired' = 'true', false)`,
      question: sql<boolean>`${tasks.session} is null or coalesce(${tasks.session}->>'text', '') <> ''`,
      prState: tasks.prState,
      ci: tasks.ci,
      updatedAt: tasks.updatedAt,
      provider: tasks.provider,
      project: tasks.project,
      title: sql<string>`case when ${messages.meta}->'codingTask'->>'id' = ${tasks.id}::text then coalesce(${threads.title}, ${tasks.title}) else ${tasks.title} end`,
    })
    .from(tasks)
    .leftJoin(
      threads,
      and(eq(threads.orgId, orgId), eq(threads.channelId, channelId), eq(threads.rootMessageId, tasks.threadId)),
    )
    .leftJoin(
      messages,
      and(eq(messages.orgId, orgId), eq(messages.channelId, channelId), eq(messages.id, tasks.threadId)),
    )
    .where(
      and(
        eq(tasks.orgId, orgId),
        eq(tasks.channelId, channelId),
        visibleCodingTask,
        sql`${threads.state} is distinct from 'archived'`,
        or(
          isNull(tasks.threadId),
          and(sql`${messages.id} is not null`, holdsThreadSql(orgId), isNull(messages.threadId)),
        ),
        or(
          running,
          and(open, gte(tasks.createdAt, new Date(now - 14 * DAY))),
          and(sql`${open} is not true`, gte(tasks.updatedAt, new Date(now - DAY))),
        ),
      ),
    )
    .orderBy(
      desc(sql`case when ${tasks.state} = 'waiting' then 2 when ${running} then 1 else 0 end`),
      desc(tasks.createdAt),
      desc(tasks.id),
    );
  return {
    tasks: rows.map(({ approval, question, threadState, updatedAt, ...row }) => ({
      ...row,
      // As in the Threads list, a discussion with replies but no metadata row is open.
      threadState: row.threadId ? (threadState ?? ("open" as const)) : null,
      waitingFor: waitingFor(row.state, approval, question),
      updatedAt: updatedAt.toISOString(),
    })),
  };
}
