import { LOOKS, type PlanStep } from "@agenteschat/adapters/browser-device";
import { readScript } from "@agenteschat/adapters/browser-script";
import { and, desc, eq, inArray, schema, sql } from "@agenteschat/db";
import type { ToolContext } from "../tools/types";
import { runsOf, sharedRequest, stopped } from "./device-parts";
import { isOpeningSql } from "./open-page";
import { PERSONAL_BROWSER } from "./types";

/**
 * How agents on one request wait for each other (ADR 0341 §7), so what one does next, or is shown, has the others'
 * work in it, and no turn of a model goes on it. The browser asks here again and again once it gets to such a line.
 *
 * `wait team`: until all of them have done their pieces. Any number may wait for each other: each one's waits for all
 * are counted, and a colleague that came to as many of its own is there too.
 *
 * `wait NAME`: until what that one makes is there, which has to come first. It is once that one's piece is in, or as
 * soon as it told this agent so by name. When they wait for each other, one of them goes on (`goesFirst`). The first
 * such wait is a short one: most often a part of what was to come after it needn't, and only the agent can tell which.
 * While that one itself waits for another, the time doesn't count: nobody can do much yet.
 *
 * Nobody is waited for whose run failed, was stopped or waits for a person. That one's piece isn't in, and whoever
 * waits is told so.
 */
const { agentRuns, agentRunSteps: steps, messages } = schema;

/**
 * One between two calls thinks for less than this. Longer, it has done its piece and is writing its answer. Where what
 * it makes has to come first, it is given longer.
 */
const THINKS_MS = { all: 3_500, one: 9_000 };
/** Nobody is waited for longer: for the pieces themselves, for what is made to fit after that, and for what comes first. */
const MOST_MS = { pieces: 45_000, fit: 20_000, one: 45_000, oneFirst: 20_000 };

type Run = Pick<ToolContext, "db" | "orgId" | "runId">;
type Shared = NonNullable<Awaited<ReturnType<typeof sharedRequest>>>;
type Colleague = Shared["team"][number];
/** Where a run stands and waits for some by name: the step, whom for, since when, and whether it has done anything yet. */
interface Stands {
  step: number;
  for: string[];
  since: number;
  made: boolean;
}

const acts = ({ action, team }: PlanStep) => !team && !LOOKS.has(action);
const ALL = /^(?:for\s+)?(?:the\s+|my\s+|your\s+)?(?:team|everyone|everybody|others|colleagues)$/i;
const called = (name: string) => (c: Colleague) =>
  [c.name, c.name.split(" ")[0]].some((own) => own?.toLowerCase() === name.trim().toLowerCase());

/** The colleagues a line waits for: all, or these. None: it waits for words on the page. */
function waitedFor({ action, text }: PlanStep, team: Colleague[]): PlanStep["team"] {
  if (action !== "wait" || typeof text !== "string" || !team.length) return;
  if (ALL.test(text.trim())) return true;
  const names = text.replace(/^for\s+/i, "").split(/\s*,\s*|\s+(?:and|e|y)\s+/);
  const found = names.flatMap((name) => team.find(called(name))?.id ?? []);
  return found.length === names.length ? found : undefined;
}

/** The steps with those that wait for colleagues marked (`PlanStep.team`). */
export async function withWaits(all: PlanStep[], shared: () => Promise<Shared | undefined>): Promise<PlanStep[]> {
  if (!all.some((step) => step.action === "wait")) return all;
  const request = await shared();
  return all.map((step) => {
    const team = request && waitedFor(step, request.team);
    return team ? { ...step, team } : step;
  });
}

/** Each call of this run, the last one first: what it does, how often it had waited for all by then, where it stands. */
const callsOf = ({ db, orgId, runId }: Run) =>
  db
    .select({
      id: steps.id,
      script: sql<string>`coalesce(${steps.data} -> 'input' ->> 'do', '')`,
      waits: sql<number>`coalesce((${steps.data} ->> 'waits')::int, 0)`,
      stands: sql<Stands | null>`${steps.data} -> 'stands'`,
    })
    .from(steps)
    .where(
      and(
        eq(steps.orgId, orgId),
        eq(steps.runId, runId),
        eq(steps.kind, "tool_call"),
        sql`${steps.data} ->> 'name' = ${PERSONAL_BROWSER}`,
      ),
    )
    .orderBy(desc(steps.seq));

/** Whether this run waited for all its colleagues in the call it is in, and in one before it. */
export async function waited(run: Run) {
  const [now, ...before] = await callsOf(run);
  return { now: !!now?.waits, before: before.some(({ waits }) => waits > 0) };
}

/** Whom this run's last call still waited for by name as it ended. None: whoever it waited for was done. */
export async function leftWaitingFor(run: Run) {
  const [now] = await callsOf(run);
  const team = now?.stands ? ((await sharedRequest(run))?.team ?? []) : [];
  return team.filter(({ id }) => now?.stands?.for.includes(id)).map(({ name }) => name);
}

/** The colleagues' runs on the same request that aren't over, and how each stands. */
function open({ db, orgId }: Run, { same, team }: Shared) {
  // What its run opened with is no piece of its own: it may be about to begin.
  const call = sql`${steps.kind} = 'tool_call' and ${steps.data} ->> 'name' = ${PERSONAL_BROWSER} and not ${isOpeningSql}`;
  const answer = sql`${steps.kind} = 'tool_result'`;
  const answered = sql`max(${steps.createdAt}) filter (where ${answer})`;
  return (
    db
      .select({
        id: agentRuns.id,
        agentId: agentRuns.agentId,
        waits: sql<number>`coalesce(max((${steps.data} ->> 'waits')::int) filter (where ${call}), 0)`,
        stands: sql<Stands | null>`(array_agg(${steps.data} -> 'stands' order by ${steps.seq} desc) filter (where ${call}))[1]`,
        /** When whoever it last waited for by name was done. */
        stood: sql<number>`coalesce(max((${steps.data} ->> 'stood')::float8) filter (where ${call}), 0)`,
        /** It has called the browser, got its answer, and has been silent since: for how long. Null: it is in a call. */
        silent: sql<
          number | null
        >`case when max(${steps.seq}) filter (where ${answer}) > max(${steps.seq}) filter (where ${call})
        then (extract(epoch from now() - ${answered}) * 1000)::float8 end`,
      })
      .from(agentRuns)
      .innerJoin(messages, and(eq(messages.orgId, orgId), eq(messages.id, agentRuns.triggerMessageId)))
      .leftJoin(
        steps,
        and(eq(steps.orgId, orgId), eq(steps.runId, agentRuns.id), inArray(steps.kind, ["tool_call", "tool_result"])),
      )
      // One that waits for a person goes on nobody knows when.
      .where(
        and(
          eq(agentRuns.orgId, orgId),
          inArray(
            agentRuns.agentId,
            team.map(({ id }) => id),
          ),
          inArray(agentRuns.status, ["queued", "running"]),
          same,
        ),
      )
      .groupBy(agentRuns.id)
  );
}

/**
 * One look at the colleagues that the step at this place of a call waits for: how it stands, in words, if it is over,
 * and for how long it may be waited for. `nth`: the how manieth wait for all of its run it is. `told`: the runs of those
 * that told this agent something by name since it last waited so, as the browser heard them.
 */
export async function lookForColleagues(
  run: Run & Pick<ToolContext, "agentId">,
  all: PlanStep[],
  at: number,
  told: string[] = [],
): Promise<{ said: string; over: boolean; most: number; nth?: number }> {
  const { db, orgId, agentId } = run;
  const request = await sharedRequest(run);
  const mark = request && all[at] && waitedFor(all[at], request.team);
  if (!request || !mark) return { said: "Nobody else is on this request.", over: true, most: 0 };
  const some = Array.isArray(mark) ? mark : undefined;
  const who = request.team.filter(({ id }) => !some || some.includes(id));
  const [now, ...before] = await callsOf(run);
  const inThisCall = all.slice(0, at + 1).filter(({ team }) => team === true).length;
  const waits = Math.max(0, ...before.map((call) => call.waits)) + inThisCall;
  const stood = some && now?.stands?.step === at ? now.stands : undefined;
  const keep = async (data: ReturnType<typeof sql>) => {
    if (now)
      await db
        .update(steps)
        .set({ data })
        .where(and(eq(steps.orgId, orgId), eq(steps.id, now.id)));
  };
  const mine: Stands = stood ?? {
    step: at,
    for: some ?? [],
    since: Date.now(),
    made: all.slice(0, at).some(acts) || before.some(({ script }) => readScript(script).steps.some(acts)),
  };
  if (some && !stood) await keep(sql`${steps.data} || jsonb_build_object('stands', ${JSON.stringify(mine)}::jsonb)`);
  if (now && !some && now.waits < waits) await keep(sql`jsonb_set(${steps.data}, '{waits}', ${`${waits}`}::jsonb)`);
  const [runs, lasts] = await Promise.all([open(run, request), runsOf(run, request)]);
  /** Whom this one waits for now, by name. */
  const standing = (id: string) => runs.find((one) => one.agentId === id && one.silent === null)?.stands;
  /** It waits for this agent itself, or for one that does. */
  const waitsForMe = (id: string, seen: string[] = []): boolean =>
    !seen.includes(id) && !!standing(id)?.for.some((next) => next === agentId || waitsForMe(next, [...seen, id]));
  /**
   * They wait for each other, and this agent is the one to go on: the other has done something it may have waited for,
   * and it hasn't. With both alike it is whoever came first, as what it waited for came with the other's arrival.
   */
  const goesFirst = (id: string) => {
    const other = standing(id);
    return !!other && waitsForMe(id) && (other.made === mine.made ? other.since > mine.since : other.made);
  };
  const there = ({ id, agentId: by, waits: theirs, silent }: (typeof runs)[number]) =>
    some
      ? told.includes(id) || theirs > waits || (silent ?? 0) > THINKS_MS.one || goesFirst(by)
      : theirs >= waits || (silent ?? 0) > THINKS_MS.all;
  const busy = new Set(runs.flatMap((one) => (there(one) ? [] : [one.agentId])));
  const left = who.filter(({ id }) => busy.has(id));
  /** Those of them that aren't at work and have nothing in. One that said by name that it does has. */
  const without = (is: (status?: string) => boolean) =>
    who.filter(({ id }) => {
      const last = lasts.get(id);
      return !!last && !told.includes(last.id) && is(last.status);
    });
  const [ended, asking] = [
    without(stopped),
    without((status) => status === "waiting_approval" || status === "waiting_input"),
  ];
  const names = (these: Colleague[]) => these.map(({ name }) => name).join(", ");
  const missing = [
    ended.length &&
      `Stopped before the end: ${names(ended)}. What is missing of that piece is free: to take it, begin your next call with # and what you make of it.`,
    asking.length &&
      `Waiting for the person: ${names(asking)}. Make what can be made without that piece, and say in your reply what comes after it.`,
  ].filter(Boolean);
  if (some && missing.length) {
    await keep(sql`${steps.data} - 'stands'`);
    return { said: missing.join(" "), over: false, most: 0 };
  }
  // An earlier call that ended without whoever it waited for still says so.
  const again = before.some(({ stands }) => stands?.for.some((id) => some?.includes(id)));
  /** Since when all it waits for are at work themselves. */
  const from = runs
    .filter((one) => left.some(({ id }) => id === one.agentId))
    .map(({ agentId: by, stood }) => (standing(by) ? Date.now() : stood));
  const soon = Math.max(0, ...from.map((at) => at - mine.since)) + MOST_MS.oneFirst;
  const most = some ? (again ? MOST_MS.one : Math.min(soon, MOST_MS.one)) : waits > 1 ? MOST_MS.fit : MOST_MS.pieces;
  const nth = some ? {} : { nth: waits };
  if (left.length)
    return { said: [`Still at their pieces: ${names(left)}.`, ...missing].join(" "), over: false, most, ...nth };
  if (some) await keep(sql`(${steps.data} - 'stands') || jsonb_build_object('stood', ${Date.now()}::float8)`);
  const done = who.filter((one) => ![...ended, ...asking].includes(one));
  const here = !some && !missing.length ? "Everyone's piece is in." : done.length && `In by now: ${names(done)}.`;
  return { said: [here, ...missing].filter(Boolean).join(" "), over: true, most, ...nth };
}
