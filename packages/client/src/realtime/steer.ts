import { useMemo, useSyncExternalStore } from "react";
import type { ActiveRun, Message, WaitMessageOutcome } from "../api/types";

/**
 * What became of a message a person sent while an agent worked or waited (it
 * went into the agent's task in progress), so they always know:
 * - `waiting`: "Ada lê na próxima pausa" (queued on the run; also on the new
 *   run it was handed to when the first one ended without reading it);
 * - `now`: "Ada parou para ler" (sent with "Parar e mandar", or it woke a
 *   waiting run), until it is read;
 * - `delivered`: "Ada recebeu" (handed to Claude Code mid-turn, read at its
 *   next tool boundary);
 * - `held`: "Ada lê depois da sua decisão" (the run waits for an
 *   approval: chat text never decides one);
 * - `read`: "Ada leu";
 * - `resolved`: "Ada encerrou o pedido de ajuda" (it ended the run's wait,
 *   e.g. "pronto, loguei" closed the browser help).
 * Nothing sent to an agent goes nowhere: a run that ends without reading a
 * message hands it to a new run (`agent.run.redispatched`), and the receipt
 * follows it there.
 *
 * Live from `agent.run.steered` (with `now`), `agent.run.delivered`,
 * `agent.run.read`, `agent.run.redispatched`, `agent.run.wait_message` and the
 * run's start and end; on load and reconnect from the messages'
 * `meta.steeredRunIds` and the channel's active runs (`pendingMessageIds`): a
 * message still pending in an active run (or about to start one) waits, held
 * when that run waits for an approval; otherwise its run read it.
 *
 * One store per app, fed by `RealtimeConnection` (events) and the HTTP client
 * (message lists, active runs), so web and phone read it the same way:
 * `useSteerState(orgId, channelId, messageId)`.
 */
export type SteerPhase = "waiting" | "now" | "delivered" | "held" | "read" | "resolved";

export interface SteerState {
  runId: string;
  agentId: string;
  state: SteerPhase;
}

interface LiveSteer extends SteerState {
  channelId: string;
  /** When we heard it (an active-runs list asked earlier can't undo it). */
  at: number;
  /** It starts its run (handed over from a run that ended): read once that run is under way. */
  starts?: true;
}

/** An active run as last listed: its agent, its unread messages, what started it, and its status. */
interface ListedRun {
  agentId: string;
  pending: string[];
  trigger: string | null;
  status: string;
}

/** What the message lists say of a message, and the runs it was heard leaving. */
interface SeededSteer {
  channelId: string;
  /** The runs it went into (agent from its receipts, when known). */
  runs: { runId: string; agentId: string | null }[];
  /** When the list that said so was asked for (one asked earlier can't undo it); 0 when none did yet. */
  at: number;
  /** The runs it left, by when that was heard: a list asked before still names it there. */
  left?: Record<string, number>;
}

export interface SteerStoreState {
  /** From events, by message id: one per run it went into, the last heard of at the end. */
  live: Record<string, LiveSteer[]>;
  /** From message lists, by message id. */
  seeded: Record<string, SeededSteer>;
  /** The active runs of each channel as last listed, by run id. */
  active: Record<string, Record<string, ListedRun>>;
  /** Stopped replies someone continued ("Continuar"): message id → the new run. */
  continued: Record<string, string>;
}

export const emptySteer: SteerStoreState = { live: {}, seeded: {}, active: {}, continued: {} };

/** The events this store reads (the rest pass through unchanged). */
export type SteerEvent =
  | {
      type: "agent.run.steered";
      channelId: string;
      runId: string;
      agentId?: string;
      messageId: string;
      now?: boolean;
      stop?: boolean;
    }
  | { type: "agent.run.read"; channelId: string; runId: string; agentId: string; messageIds: string[] }
  | { type: "agent.run.delivered"; channelId: string; runId: string; agentId: string; messageIds: string[] }
  | {
      type: "agent.run.redispatched";
      channelId: string;
      runId: string;
      newRunId: string;
      agentId: string;
      messageIds: string[];
    }
  | {
      type: "agent.run.wait_message";
      channelId: string;
      runId: string;
      agentId: string;
      messageId: string;
      outcome: WaitMessageOutcome;
    }
  | { type: "agent.run.released"; channelId: string; runId: string; agentId: string; messageId: string }
  | { type: "agent.passed"; channelId: string; runId: string }
  | { type: "agent.run"; channelId: string; runId: string; status: string }
  | { type: "agent.typing" | "agent.delta" | "agent.tool"; channelId: string; runId: string }
  | { type: "run.continued"; channelId: string; runId: string; newRunId: string; messageId: string }
  | { type: "run.finished"; channelId: string; runId: string; status: string }
  | { type: "run.canceled"; channelId: string; runId: string }
  | { type: string };

/** `record` without `key`. */
function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record;
  return rest;
}

/** Final: nothing later about the same run takes it back. */
const settled = (s: Pick<LiveSteer, "state">) => s.state === "read" || s.state === "resolved";

/** Whether the message was heard leaving this run after `askedAt`: a list asked then is wrong about that run. */
const leftSince = (state: SteerStoreState, messageId: string, runId: string, askedAt: number) =>
  (state.seeded[messageId]?.left?.[runId] ?? 0) > askedAt;

/** Rewrites the live entries (`fix` returns the entry itself to leave it). */
function eachLive(state: SteerStoreState, fix: (s: LiveSteer, messageId: string) => LiveSteer): SteerStoreState {
  let live = state.live;
  for (const [id, list] of Object.entries(state.live)) {
    const next = list.map((s) => fix(s, id));
    if (next.every((s, i) => s === list[i])) continue;
    if (live === state.live) live = { ...state.live };
    live[id] = next;
  }
  return live === state.live ? state : { ...state, live };
}

const eachOfRun = (state: SteerStoreState, runId: string, fix: (s: LiveSteer) => LiveSteer) =>
  eachLive(state, (s) => (s.runId === runId ? fix(s) : s));

/** `live` with nothing of this run on the message; what other runs did with it stays. */
function offRun(live: SteerStoreState["live"], messageId: string, runId: string): SteerStoreState["live"] {
  const list = live[messageId];
  if (!list?.some((s) => s.runId === runId)) return live;
  const rest = list.filter((s) => s.runId !== runId);
  return rest.length > 0 ? { ...live, [messageId]: rest } : without(live, messageId);
}

/**
 * The run answered or passed: it read what it had. A run that failed or was stopped keeps its
 * unread messages as they are: the server hands them to a new run (`agent.run.redispatched`),
 * and a reconnect's active-runs list settles them if that event was missed.
 */
const endRun = (state: SteerStoreState, runId: string) =>
  eachOfRun(state, runId, (s) => (settled(s) ? s : { ...s, state: "read" }));

/** The run is under way: the messages it was started with are in its conversation now. */
const startRun = (state: SteerStoreState, runId: string) =>
  eachOfRun(state, runId, (s) => (s.starts && s.state === "waiting" ? { ...s, state: "read" } : s));

/** Sets these messages' phase on `e.runId`, except where `keep` says that run already got further. */
function mark(
  state: SteerStoreState,
  e: { channelId: string; runId: string; agentId: string },
  ids: string[],
  phase: SteerPhase,
  now: number,
  keep: (current: LiveSteer) => boolean,
): SteerStoreState {
  let live = state.live;
  for (const id of ids) {
    const list = state.live[id] ?? [];
    const current = list.find((s) => s.runId === e.runId);
    if (current && keep(current)) continue;
    if (live === state.live) live = { ...state.live };
    live[id] = [
      ...list.filter((s) => s !== current),
      { runId: e.runId, agentId: e.agentId, channelId: e.channelId, state: phase, at: now },
    ];
  }
  return live === state.live ? state : { ...state, live };
}

export function applySteerEvent(state: SteerStoreState, event: SteerEvent, now = Date.now()): SteerStoreState {
  switch (event.type) {
    case "agent.run.steered": {
      const e = event as Extract<SteerEvent, { type: "agent.run.steered" }>;
      // A "stop": the run is being canceled; the receipt says so, not this.
      if (e.stop) {
        const live = offRun(state.live, e.messageId, e.runId);
        return live === state.live ? state : { ...state, live };
      }
      const agentId = e.agentId ?? state.live[e.messageId]?.at(-1)?.agentId;
      if (!agentId) return state;
      // Already further along on this run (events can cross): never back to waiting.
      return mark(
        state,
        { ...e, agentId },
        [e.messageId],
        e.now ? "now" : "waiting",
        now,
        (c) => c.state !== "waiting",
      );
    }
    case "agent.run.delivered": {
      const e = event as Extract<SteerEvent, { type: "agent.run.delivered" }>;
      // Handed over, not read yet: never undoes a "leu" (or a held one) on the same run.
      return mark(state, e, e.messageIds, "delivered", now, (c) => settled(c) || c.state === "held");
    }
    case "agent.run.read": {
      const e = event as Extract<SteerEvent, { type: "agent.run.read" }>;
      // "Encerrou o pedido de ajuda" says more than "leu": it stays.
      return mark(state, e, e.messageIds, "read", now, (c) => c.state === "resolved");
    }
    case "agent.run.wait_message": {
      const e = event as Extract<SteerEvent, { type: "agent.run.wait_message" }>;
      // `woke`: the run stopped waiting to read it, like "Parar e mandar".
      const phase: SteerPhase = e.outcome === "resolved" ? "resolved" : e.outcome === "held" ? "held" : "now";
      const keep = phase === "resolved" ? (c: LiveSteer) => c.state === "resolved" : settled;
      return mark(state, e, [e.messageId], phase, now, keep);
    }
    case "agent.run.redispatched": {
      const e = event as Extract<SteerEvent, { type: "agent.run.redispatched" }>;
      // It follows to the new run, waiting there (whatever the old run's end said: it hadn't read it),
      // unless the new run already got further with it.
      let live = state.live;
      for (const id of e.messageIds) {
        live = offRun(live, id, e.runId);
        const list = live[id] ?? [];
        if (list.some((s) => s.runId === e.newRunId)) continue;
        const { newRunId: runId, agentId, channelId } = e;
        live = { ...live, [id]: [...list, { runId, agentId, channelId, state: "waiting", at: now, starts: true }] };
      }
      return live === state.live ? state : { ...state, live };
    }
    case "agent.run.released": {
      const e = event as Extract<SteerEvent, { type: "agent.run.released" }>;
      // Not for that agent after all (the triage): nothing about that run is said under it any more.
      const live = offRun(state.live, e.messageId, e.runId);
      const listed = state.seeded[e.messageId] ?? { channelId: e.channelId, runs: [], at: 0 };
      const seeded = {
        ...state.seeded,
        [e.messageId]: {
          ...listed,
          runs: listed.runs.filter((r) => r.runId !== e.runId),
          left: { ...listed.left, [e.runId]: now },
        },
      };
      const here = state.active[e.channelId];
      const run = here?.[e.runId];
      const active = run?.pending.includes(e.messageId)
        ? {
            ...state.active,
            [e.channelId]: { ...here, [e.runId]: { ...run, pending: run.pending.filter((id) => id !== e.messageId) } },
          }
        : state.active;
      return { ...state, live, seeded, active };
    }
    case "agent.run":
    case "agent.typing":
    case "agent.delta":
    case "agent.tool": {
      const e = event as { type: string; runId?: unknown; status?: unknown };
      if (typeof e.runId !== "string") return state;
      if (e.status === "done") return endRun(state, e.runId);
      if (e.type === "agent.run" && e.status !== "running") return state;
      return startRun(state, e.runId);
    }
    case "agent.passed":
      return endRun(state, (event as Extract<SteerEvent, { type: "agent.passed" }>).runId);
    case "run.finished": {
      const e = event as Extract<SteerEvent, { type: "run.finished" }>;
      return e.status === "done" ? endRun(state, e.runId) : state;
    }
    case "run.continued": {
      const e = event as Extract<SteerEvent, { type: "run.continued" }>;
      if (state.continued[e.messageId] === e.newRunId) return state;
      return { ...state, continued: { ...state.continued, [e.messageId]: e.newRunId } };
    }
    default:
      return state;
  }
}

/**
 * A message list arrived (asked at `askedAt`): which runs each person's message went into, and stopped replies already
 * continued. Read again (a reconnect), it brings the runs a message went into or left meanwhile.
 */
export function seedSteerMessages(
  state: SteerStoreState,
  channelId: string,
  list: Message[],
  askedAt = Date.now(),
): SteerStoreState {
  let seeded = state.seeded;
  let continued = state.continued;
  for (const m of list) {
    const runIds = Array.isArray(m.meta?.steeredRunIds) ? m.meta.steeredRunIds : [];
    const kept = seeded[m.id];
    if (m.author?.type === "person" && (kept ? askedAt >= kept.at : runIds.length > 0)) {
      const runs = runIds
        .filter((id): id is string => typeof id === "string" && !leftSince(state, m.id, id, askedAt))
        .map((runId) => ({
          runId,
          agentId: m.receipts?.handled.find((h) => h.runId === runId)?.agentId ?? null,
        }));
      if (seeded === state.seeded) seeded = { ...state.seeded };
      seeded[m.id] = { ...kept, channelId, runs, at: askedAt };
    }
    const next = continuedRunIdOf(m);
    if (next && continued[m.id] !== next) {
      if (continued === state.continued) continued = { ...state.continued };
      continued[m.id] = next;
    }
  }
  return seeded === state.seeded && continued === state.continued ? state : { ...state, seeded, continued };
}

/**
 * Where a message still waits among a channel's active runs (the runs it went into first): pending
 * in one (held while that run waits for an approval), or the message a queued run starts with (it
 * was handed over when its first run ended). Null: no active run still has it unread.
 */
function waitingIn(
  listed: Record<string, ListedRun>,
  messageId: string,
  first: string[],
): (SteerState & { starts?: true }) | null {
  const order = [...first.filter((id) => listed[id]), ...Object.keys(listed).filter((id) => !first.includes(id))];
  for (const runId of order) {
    const a = listed[runId] as ListedRun;
    if (a.pending.includes(messageId)) {
      return { runId, agentId: a.agentId, state: a.status === "waiting_approval" ? "held" : "waiting" };
    }
    if (a.trigger === messageId && a.status === "queued") {
      return { runId, agentId: a.agentId, state: "waiting", starts: true };
    }
  }
  return null;
}

/**
 * The channel's active runs as the server lists them (`GET …/active-runs`, asked at `askedAt`):
 * the truth for messages heard about before the question (missed events after a reconnect).
 */
export function reconcileSteer(
  state: SteerStoreState,
  channelId: string,
  runs: ActiveRun[],
  askedAt = Date.now(),
): SteerStoreState {
  const active: Record<string, ListedRun> = {};
  for (const r of runs) {
    active[r.runId] = {
      agentId: r.agentId,
      pending: (r.pendingMessageIds ?? []).filter((id) => !leftSince(state, id, r.runId, askedAt)),
      trigger: r.triggerMessageId ?? null,
      status: r.status,
    };
  }
  const next = eachLive(state, (s, id) => {
    if (s.channelId !== channelId || settled(s) || s.at > askedAt) return s;
    // A message goes from one run to another of the same agent: a colleague's run that has it too says nothing of this.
    const own = Object.fromEntries(Object.entries(active).filter(([, a]) => a.agentId === s.agentId));
    const where = waitingIn(own, id, [s.runId]);
    // Still unread on its run: what we heard stands.
    if (where?.runId === s.runId) return s;
    // Handed to another run (we missed the event), or its run read it.
    return where ? { ...s, ...where } : { ...s, state: "read" };
  });
  return { ...next, active: { ...state.active, [channelId]: active } };
}

/**
 * What this run did with a message sent while it worked, whatever the other runs it went into did; null when it isn't
 * known to have gone into this one.
 */
export function steerPhaseOn(
  state: SteerStoreState,
  messageId: string,
  { runId, channelId }: { runId: string; channelId: string },
): SteerPhase | null {
  const live = state.live[messageId]?.find((s) => s.runId === runId);
  if (live) return live.state;
  const listed = state.active[channelId]?.[runId];
  if (listed?.pending.includes(messageId)) return listed.status === "waiting_approval" ? "held" : "waiting";
  return listed && state.seeded[messageId]?.runs.some((r) => r.runId === runId) ? "read" : null;
}

/** The steer state of a message (its last news, when several runs have it), or null (not sent into a task, or not known yet). */
export function steerStateIn(state: SteerStoreState, messageId: string): SteerState | null {
  const live = state.live[messageId]?.at(-1);
  if (live) return { runId: live.runId, agentId: live.agentId, state: live.state };
  const seeded = state.seeded[messageId];
  const listed = seeded ? state.active[seeded.channelId] : undefined;
  if (!seeded?.runs.length || !listed) return null;
  const where = waitingIn(
    listed,
    messageId,
    seeded.runs.map((r) => r.runId),
  );
  if (where) return { runId: where.runId, agentId: where.agentId, state: where.state };
  for (const r of seeded.runs) {
    const agentId = r.agentId ?? listed[r.runId]?.agentId;
    if (agentId) return { runId: r.runId, agentId, state: "read" };
  }
  return null;
}

/** The server annotates the end that was continued. A stopped job can have both canceled and workEnd. */
export function withContinued(meta: Record<string, unknown> | undefined, newRunId: string): Record<string, unknown> {
  for (const key of ["canceled", "workEnd", "usageWait", "brainInterrupted", "interrupted"]) {
    const end = meta?.[key];
    if (!end || typeof end !== "object") continue;
    if ("continuedRunId" in end && end.continuedRunId) return meta ?? {};
    return { ...meta, [key]: { ...end, continuedRunId: newRunId } };
  }
  return meta ?? {};
}

/**
 * The run that continues this stopped reply (`meta.canceled.continuedRunId`), this reply of a run that ended at
 * its step limit before runs had none (`meta.stepLimit.continuedRunId`), this end of a long work
 * (`meta.workEnd.continuedRunId`), or this answer cut off midway (`cutAnswer`), if any.
 */
export function continuedRunIdOf(message: Pick<Message, "meta">): string | null {
  const meta = message.meta;
  const ended = (meta?.canceled ?? meta?.stepLimit ?? meta?.workEnd ?? meta?.brainInterrupted ?? meta?.interrupted) as
    | { continuedRunId?: unknown }
    | undefined;
  return typeof ended?.continuedRunId === "string" ? ended.continuedRunId : null;
}

// ── The app's one store ───────────────────────────────────────────────────────

/** Messages each of the store's records keeps: a day-long session hears and lists many. Past it, the oldest half goes. */
export const STEER_KEPT = 2000;

const latest = <V>(record: Record<string, V>): Record<string, V> => {
  const ids = Object.keys(record);
  if (ids.length <= STEER_KEPT) return record;
  return Object.fromEntries(ids.slice(-STEER_KEPT / 2).map((id) => [id, record[id] as V]));
};

/** `state` with its records by message held to `STEER_KEPT` (their latest entries); the same object when within it. */
export function keptSteer(state: SteerStoreState): SteerStoreState {
  const live = latest(state.live);
  const seeded = latest(state.seeded);
  const continued = latest(state.continued);
  return live === state.live && seeded === state.seeded && continued === state.continued
    ? state
    : { ...state, live, seeded, continued };
}

let current: SteerStoreState = emptySteer;
const listeners = new Set<() => void>();

function update(next: SteerStoreState) {
  if (next === current) return;
  current = keptSteer(next);
  for (const l of [...listeners]) l();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Fed by `RealtimeConnection` and the HTTP client; tests may feed and reset it by hand. */
export const steerStore = {
  get: () => current,
  apply: (event: SteerEvent, now = Date.now()) => update(applySteerEvent(current, event, now)),
  seed: (channelId: string, list: Message[], askedAt?: number) =>
    update(seedSteerMessages(current, channelId, list, askedAt)),
  reconcile: (channelId: string, runs: ActiveRun[], askedAt?: number) =>
    update(reconcileSteer(current, channelId, runs, askedAt)),
  subscribe,
  reset: () => update(emptySteer),
};

/** The whole store, for what looks up more than one message as it is drawn (`runsOnLine`). */
export const useSteerStore = () => useSyncExternalStore(subscribe, steerStore.get, steerStore.get);

/** The steer state of a message right now (outside React). */
export const steerStateOf = (messageId: string) => steerStateIn(current, messageId);

/** The run that continues this stopped reply, heard live or from its meta. */
export const continuedRunOf = (messageId: string) => current.continued[messageId] ?? null;

const keyOf = (s: SteerState | null) => (s ? `${s.state}|${s.runId}|${s.agentId}` : "");

/**
 * Under a person's message: "lê na próxima pausa" / "parou para ler" / "recebeu" / "lê depois da sua
 * decisão" / "leu" / "encerrou o pedido de ajuda", or null.
 * `orgId` and `channelId` name where the message is (ids are unique; the store is the app's).
 */
export function useSteerState(_orgId: string, _channelId: string, messageId: string): SteerState | null {
  const key = useSyncExternalStore(
    subscribe,
    () => keyOf(steerStateOf(messageId)),
    () => "",
  );
  return useMemo(() => {
    if (!key) return null;
    const [state, runId, agentId] = key.split("|") as [SteerPhase, string, string];
    return { runId, agentId, state };
  }, [key]);
}

/** "Continuar" was used on this stopped reply (here or on another device): the new run's id, or null. */
export function useContinuedRun(messageId: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => continuedRunOf(messageId),
    () => null,
  );
}
