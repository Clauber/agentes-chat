import type { PlanStep } from "@agenteschat/adapters/browser-device";
import { readScript } from "@agenteschat/adapters/browser-script";
import { and, desc, eq, gte, inArray, isNotNull, notInArray, or, schema, sql } from "@agenteschat/db";
import type { Judge } from "../judge";
import type { ToolContext } from "../tools/types";
import { isOpening } from "./open-page";
import { PERSONAL_BROWSER } from "./types";

/**
 * Who does what of a request several agents got at once, once they are at work (ADR 0341 §7). What the request itself
 * says is divided before they start (`divideRequest`). Whatever else one takes, it says with its first steps, and the
 * calibrated judge tells, in the time of a click, whether a colleague is already on that same piece. The first to say
 * it has it.
 */
const { agentRuns, agentRunSteps: steps, agents, messages } = schema;

/**
 * Above it a part is one a colleague already has, whole. Chosen on parts written by real agents: of those with work of
 * their own none came above 0.1, two that share an instrument or some rows included.
 */
const SAME = 0.3;

export interface Part {
  name: string;
  part: string;
}

/** Whom a request also went to, and the id it has in each one's conversation: the panel puts their place after it. */
function sentTo(meta: Record<string, unknown> | null | undefined) {
  const all = Array.isArray(meta?.team) ? (meta.team as Record<string, unknown>[]) : [];
  const team = all.flatMap(({ id, name, part }) =>
    typeof id === "string" && typeof name === "string"
      ? [{ id, name, part: typeof part === "string" ? part : undefined }]
      : [],
  );
  const [id] = typeof meta?.clientId === "string" ? meta.clientId.split(":") : [];
  return { id, team };
}

/** The request this run is about, when several agents got it at once: the others, and which messages are the same one. */
export async function sharedRequest({ db, orgId, runId }: Pick<ToolContext, "db" | "orgId" | "runId">) {
  const [own] = await db
    .select({ body: messages.body, at: messages.createdAt, userId: messages.authorUserId, meta: messages.meta })
    .from(agentRuns)
    .innerJoin(messages, and(eq(messages.orgId, orgId), eq(messages.id, agentRuns.triggerMessageId)))
    .where(and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, runId)));
  const { team } = sentTo(own?.meta);
  if (!own?.userId || !team.length) return;
  /** This agent's own piece, settled before it started. */
  const given = (own.meta?.own as { part?: unknown } | undefined)?.part;
  const same = and(
    eq(messages.authorUserId, own.userId),
    eq(messages.body, own.body),
    sql`${messages.createdAt} between ${own.at}::timestamptz - interval '1 minute' and ${own.at}::timestamptz + interval '1 minute'`,
  );
  return { body: own.body, team, same, given: typeof given === "string" ? given : undefined };
}

type Shared = NonNullable<Awaited<ReturnType<typeof sharedRequest>>>;
/** Each colleague's own run on the request, the last one of those that have several, and how it stands. */
export async function runsOf({ db, orgId }: Pick<ToolContext, "db" | "orgId">, { team, same }: Shared) {
  const all = await db
    .select({ agentId: agentRuns.agentId, id: agentRuns.id, status: agentRuns.status })
    .from(agentRuns)
    .innerJoin(messages, and(eq(messages.orgId, orgId), eq(messages.id, agentRuns.triggerMessageId)))
    .where(
      and(
        eq(agentRuns.orgId, orgId),
        inArray(
          agentRuns.agentId,
          team.map(({ id }) => id),
        ),
        same,
      ),
    )
    .orderBy(agentRuns.createdAt);
  return new Map(all.map((run) => [run.agentId, run]));
}
/** Whether a run ended before its work was done: what was its agent's is anybody's again. */
export const stopped = (status?: string) => status === "failed" || status === "canceled";

/**
 * Which request the lines of a call are played for, and who plays on it: the page has all of them begin together. What
 * an agent is asked while it is still at work, once it has read that, is another piece than the one its run began with.
 */
export async function bandOf({ db, orgId, agentId, runId }: Pick<ToolContext, "db" | "orgId" | "agentId" | "runId">) {
  const alone = { piece: runId, band: [agentId] };
  const [run] = await db
    .select({
      channelId: agentRuns.channelId,
      at: agentRuns.createdAt,
      first: agentRuns.triggerMessageId,
      unread: agentRuns.pendingMessageIds,
    })
    .from(agentRuns)
    .where(and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, runId)));
  if (!run) return alone;
  const asked = { id: messages.id, meta: messages.meta };
  const [later] = await db
    .select(asked)
    .from(messages)
    .where(
      and(
        eq(messages.orgId, orgId),
        eq(messages.channelId, run.channelId),
        // Bounded by the run's start, so the partitioned table reads only the months it may be in (ADR 0009).
        gte(messages.createdAt, run.at),
        isNotNull(messages.authorUserId),
        sql`${messages.meta} -> 'steeredRunIds' ? ${runId}`,
        run.unread.length ? notInArray(messages.id, run.unread) : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);
  const [first] = later
    ? []
    : await db
        .select(asked)
        .from(messages)
        .where(and(eq(messages.orgId, orgId), eq(messages.id, run.first), isNotNull(messages.authorUserId)));
  const { id, team } = sentTo((later ?? first)?.meta);
  if (id && team.length) return { piece: id, band: [agentId, ...team.map((one) => one.id)] };
  return { ...alone, piece: later?.id ?? runId };
}
/** The steps with what is played (`play`) marked as of its request. */
export async function withBand(all: PlanStep[], band: () => ReturnType<typeof bandOf>): Promise<PlanStep[]> {
  if (!all.some(({ action }) => action === "play")) return all;
  const whose = await band();
  return all.map((step) => (step.action === "play" ? { ...step, ...whose } : step));
}

/**
 * What each colleague on this same request was given, and last said its part is. `first`: before this agent said its
 * own. `own`: this agent is only starting on the piece it was given.
 */
async function partsOf(call: Pick<ToolContext, "db" | "orgId" | "runId">) {
  const { db, orgId, runId } = call;
  const request = await sharedRequest(call);
  if (!request) return { request: "", others: [], own: false };
  const ids = request.team.map(({ id }) => id);
  // Its first line, in what that call asked for.
  const script = sql<string>`left(${steps.data} -> 'input' ->> 'do', 600)`;
  const [runs, calls] = await Promise.all([
    runsOf(call, request),
    db
      .select({
        id: steps.id,
        runId: steps.runId,
        status: agentRuns.status,
        name: agents.name,
        script,
        toolUseId: sql<string | null>`${steps.data} ->> 'toolUseId'`,
      })
      .from(steps)
      .innerJoin(agentRuns, and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, steps.runId)))
      .innerJoin(agents, and(eq(agents.orgId, orgId), eq(agents.id, agentRuns.agentId)))
      .innerJoin(messages, and(eq(messages.orgId, orgId), eq(messages.id, agentRuns.triggerMessageId)))
      .where(
        and(
          eq(steps.orgId, orgId),
          eq(steps.kind, "tool_call"),
          sql`${steps.data} ->> 'name' = ${PERSONAL_BROWSER}`,
          isNotNull(script),
          or(eq(steps.runId, runId), inArray(agentRuns.agentId, ids)),
          request.same,
        ),
      )
      .orderBy(steps.id),
  ]);
  const rows = calls.flatMap(({ script, ...row }) => {
    const { part } = readScript(script);
    return part ? [{ ...row, part }] : [];
  });
  const last = new Map(rows.map((r) => [r.runId, r]));
  /** Said again in a later call, a part is still from when it was first said. */
  const since = (r: { runId: string; part: string }) => rows.findIndex((o) => o.runId === r.runId && o.part === r.part);
  const mine = last.get(runId);
  const said = [...last.values()].filter((r) => r !== mine && !stopped(r.status));
  const given = request.team.filter(({ id }) => !stopped(runs.get(id)?.status));
  const others = [
    ...given.flatMap(({ name, part }) => (part ? [{ name, part, first: true }] : [])),
    ...said.map((r) => ({ name: r.name, part: r.part, first: !mine || since(r) < since(mine) })),
  ];
  // Its calls before this one, without those its run opened with.
  const before = calls.filter((c) => c.runId === runId && !isOpening(runId, c.toolUseId)).slice(0, -1);
  const own = !!request.given && before.every((c) => readScript(c.script).steps.every((s) => s.action === "read"));
  return { request: request.body, others, own };
}

/**
 * The colleagues' parts, and which of them this one repeats. Without a judge that can tell, or when it fails, nobody
 * is held back: two agents on one piece is what happened before this.
 */
export async function takePart(
  judge: Judge | undefined,
  call: Pick<ToolContext, "db" | "orgId" | "agentId" | "runId">,
  part: string,
): Promise<{ others: Part[]; same?: Part }> {
  const { request, others, own } = await partsOf(call);
  const before = others.filter((o) => o.first);
  if (!judge || own || !before.length) return { others };
  const { orgId, agentId, runId } = call;
  const answers = await judge
    .ask({
      orgId,
      agentId,
      runId,
      kind: "browser_part",
      calibrated: true,
      state: { request: request.slice(0, 1500) },
      questions: Object.fromEntries(
        before.map((other, i) => [
          `p${i}`,
          {
            type: "noul",
            instructions: {
              task: "Two colleagues work at the same time on one page. `one` is taken. Does whoever has `other` have something of their own to do, or is it that same piece again?",
              one: other.part,
              other: part,
            },
            criteria: {
              true: "The same piece again, whole, in other words or another language: nothing of their own is left",
              false:
                "Something of their own: another instrument, place, moment, rows or kind of change, even if a bit of it is shared",
            },
          },
        ]),
      ),
    })
    .catch(() => null);
  const same = before.find((_, i) => (answers?.[`p${i}`]?.noul ?? 0) > SAME);
  return { others, ...(same ? { same } : {}) };
}

/** What each colleague is on, as the agent reads it. */
export const partLines = (parts: Part[]) => parts.map(({ name, part }) => `- ${name}: ${part}`).join("\n");
