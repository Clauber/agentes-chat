import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { containersUnit } from "./agent-users";
import { procStat } from "./desktop-session";
import { errnoCode } from "./errors";
import { defaultSystem, keepScope } from "./holds";
import { AGENTS_CGROUP, agentCategorySlice, agentSlice } from "./service";

/**
 * An agent's slice at its `TasksMax` (`agentLimits`). The kernel then refuses every fork in it, so nothing of the agent
 * starts, its worker's isolation check first, and no later try goes better: what the agent left running stays there
 * after the worker that started it. `freeSlice` ends those leftovers, and only them (ADR 0057, addendum of 2026-12-29).
 */

/** With fewer than this left, a slice is full: a start needs the launcher's shells, the check and the worker's threads. */
export const SLICE_ROOM = 64;
/** How long a scope gets to end after SIGTERM, then after SIGKILL. */
const STOP_MS = 3_000;
const KILL_MS = 1_000;
/** All of it, within a worker's start (`WORKER_START_TIMEOUT_MS`), which waits for it. */
const FREE_MS = 15_000;
const LOOK_MS = 50;
/** Processes read at once. */
const READ_LANES = 64;

export interface FullSlice {
  slice: string;
  max: number;
  /** `agents.slice`: the agents all together, not this one alone. */
  shared: boolean;
}

/** An agent can start nothing: its slice, or the agents' together, is at its limit. */
export class SliceFull extends Error {
  constructor(
    readonly uid: number,
    readonly full: FullSlice,
    /** What it keeps from starting, or what fills it. No count that changes: each new text is told to the server. */
    why: string,
  ) {
    const who = full.shared ? "The agents on this computer are together" : `Agent ${uid} is`;
    super(`${who} at the limit of ${full.max} processes and threads (${full.slice})${why}`);
    this.name = "SliceFull";
  }
}

/** The agent's slice when it is full, else the agents' together when that is; null with room in both (or no cgroups). */
export function fullSlice(uid: number, root = AGENTS_CGROUP): FullSlice | null {
  for (const [slice, dir] of [
    [agentSlice(uid), path.join(root, agentSlice(uid))],
    [path.basename(AGENTS_CGROUP), root],
  ] as const) {
    const [used, max] = ["pids.current", "pids.max"].map((file) => {
      try {
        // No limit reads "max": not a number, so never full.
        return Number.parseInt(readFileSync(path.join(dir, file), "utf8"), 10);
      } catch {
        return Number.NaN;
      }
    }) as [number, number];
    if (used > max - SLICE_ROOM) return { slice, max, shared: dir === root };
  }
  return null;
}

/** What may be in use in an agent's slice though its worker doesn't run. */
export interface KeptInSlice {
  /** Its desktop: the X server's and the session's pids, and the display its programs name. */
  desktop?: { pids: number[]; display: number } | null;
  /** What it asked to keep running (`Holds.keeps`): programs, its browser or, for a time, everything. */
  held?: { pids: number[]; browser: boolean; all: boolean };
}

export interface FreeSliceOptions {
  /** Read again before each scope. */
  kept: () => KeptInSlice;
  /** Nothing is ended once this says no: the agent's worker runs again, or the runner closes. */
  idle: () => boolean;
  log: (line: string) => void;
  /** `systemctl`, as root. */
  run?: (argv: string[]) => Promise<number>;
  /** Tests: the computer. */
  root?: string;
  proc?: string;
  /** The runner's own pid: what it started and still runs is in use. */
  runner?: number;
  stopMs?: number;
  killMs?: number;
  freeMs?: number;
}

const TASK = "a background task";
const DESKTOP = "its desktop";
const CONTAINERS = "its containers";
const HELD = "something it asked to keep running";
const RUNNING = "something the runner runs for it";
const UNREAD = "programs that couldn't be checked";

interface Scope {
  unit: string;
  dir: string;
  browser: boolean;
  tasks: number;
}

/** Null once the process or the cgroup is gone; any other failure is thrown: what can't be read isn't ended. */
const read = (file: string) =>
  readFile(file, "utf8").catch((err: unknown) => {
    if (["ENOENT", "ESRCH", "ENODEV"].includes(errnoCode(err) ?? "")) return null;
    throw err;
  });
const tasksIn = async (dir: string) => Number.parseInt((await read(path.join(dir, "pids.current"))) ?? "0", 10);

/**
 * A background task's wrapper (`TaskManager.spawnWrapper`): `<runtime> …/wrap.mjs <folder>`, or a compiled runner's
 * `task-wrapper <folder>`. It lives exactly as long as its task.
 */
export function isTaskWrapper(argv: string[]): boolean {
  const via = argv.at(-2) ?? "";
  return argv.length > 2 && (via === "task-wrapper" || path.basename(via) === "wrap.mjs");
}

/**
 * The scopes in the agent's slice and its sub-slices, biggest first; never a hold's lock, nor the containers' service,
 * nor an empty one, whose program has just ended (the check that found the slice full): ending it frees nothing.
 */
async function scopesOf(uid: number, slice: string): Promise<Scope[]> {
  const lock = keepScope("").replace(/\.scope$/, "");
  const list = async (at: string, browser: boolean) => {
    const units = (await readdir(at).catch(() => [])).filter((u) => u.endsWith(".scope") && !u.startsWith(lock));
    return Promise.all(
      units.map(async (unit) => {
        const dir = path.join(at, unit);
        return { unit, dir, browser, tasks: await tasksIn(dir) };
      }),
    );
  };
  const found = await Promise.all([
    list(slice, false),
    list(path.join(slice, agentCategorySlice(uid, "cli")), false),
    list(path.join(slice, agentCategorySlice(uid, "browser")), true),
  ]);
  return found
    .flat()
    .filter((scope) => scope.tasks > 0)
    .sort((a, b) => b.tasks - a.tasks);
}

/** What a scope is in use for, null when nothing: `name` is then the program most of its processes run. */
async function useOf(scope: Scope, kept: KeptInSlice, proc: string, runner: number) {
  const { desktop, held } = kept;
  if (held?.all || (held?.browser && scope.browser)) return { use: HELD };
  const pids = ((await read(path.join(scope.dir, "cgroup.procs"))) ?? "").split("\n").filter(Boolean).map(Number);
  const stat = async (pid: number) => procStat((await read(path.join(proc, String(pid), "stat"))) ?? "");
  const stats = new Map<number, ReturnType<typeof stat>>();
  const statOf = (pid: number) => {
    const known = stats.get(pid) ?? stat(pid);
    stats.set(pid, known);
    return known;
  };
  const list = async (pid: number, file: string) =>
    ((await read(path.join(proc, String(pid), file))) ?? "").split("\0").slice(0, -1);
  const names = new Map<string, number>();
  const useOfProcess = async (pid: number): Promise<string | null> => {
    const own = await statOf(pid);
    if (!own) return null;
    names.set(own.name, (names.get(own.name) ?? 0) + 1);
    // One of these, or started by one. A program whose starter ended has init as its parent.
    const seen = new Set<number>();
    for (let at = pid; at > 1 && !seen.has(at); at = (await statOf(at))?.ppid ?? 0) {
      seen.add(at);
      if (held?.pids.includes(at)) return HELD;
      if (desktop?.pids.includes(at)) return DESKTOP;
      if (at === runner) return RUNNING;
    }
    // Podman's monitor of a container: one started outside the agent's containers service.
    if (own.name === "conmon") return CONTAINERS;
    if (isTaskWrapper(await list(pid, "cmdline"))) return TASK;
    const display = desktop && `DISPLAY=:${desktop.display}`;
    if (display && (await list(pid, "environ")).some((v) => v === display || v.startsWith(`${display}.`)))
      return DESKTOP;
    return null;
  };
  for (let i = 0; i < pids.length; i += READ_LANES) {
    const use = (await Promise.all(pids.slice(i, i + READ_LANES).map(useOfProcess))).find((u) => u !== null);
    if (use) return { use };
  }
  return { use: null, name: [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "" };
}

/**
 * Room in a full slice (`full`), for an agent whose worker isn't running: ends the scopes there that nothing uses any
 * more, the biggest first, only until half the limit is free and only while that can make room, so small programs left
 * running mostly stay. A scope ends whole, and only when none of its processes is a background task, its desktop's, a
 * container's, held by `keep_running` or still the runner's child. Null: there is room now; else why there isn't, for
 * whoever reads it. With the agents' shared limit reached it ends nothing: what fills that may be another agent's.
 */
export async function freeSlice(full: SliceFull, opts: FreeSliceOptions): Promise<SliceFull | null> {
  if (full.full.shared) return full;
  const { root = AGENTS_CGROUP, proc = "/proc", runner = process.pid } = opts;
  const { uid } = full;
  const { max } = full.full;
  const slice = path.join(root, agentSlice(uid));
  const run = opts.run ?? defaultSystem().run;
  let late = false;
  const ended = async (scope: Scope, ms: number) => {
    // By its count, not its processes: one that ended still counts until its parent (init, now) has read its exit.
    for (const until = Date.now() + ms; ; await new Promise((r) => setTimeout(r, LOOK_MS))) {
      if ((await tasksIn(scope.dir)) === 0) return true;
      if (late || Date.now() >= until) return false;
    }
  };
  const inUse = new Map<string, number>();
  const work = async () => {
    const scopes = await scopesOf(uid, slice);
    let unseen = scopes.reduce((n, scope) => n + scope.tasks, 0);
    for (const scope of scopes) {
      const now = await tasksIn(slice);
      // Enough; or never enough, not even with all the rest ended: then the rest stays.
      if (now <= max / 2 || now - unseen > max - SLICE_ROOM) break;
      unseen -= scope.tasks;
      const { use, name } = await useOf(scope, opts.kept(), proc, runner).catch(() => ({ use: UNREAD, name: "" }));
      if (late || !opts.idle()) return;
      if (use) {
        inUse.set(use, (inUse.get(use) ?? 0) + scope.tasks);
        continue;
      }
      opts.log(
        `agent ${uid} is at its limit of ${max} processes and threads: ending what it left in ${scope.unit} (${scope.tasks} of them, mostly ${name || "ended ones"})`,
      );
      await run(["/usr/bin/systemctl", "stop", "--no-block", scope.unit]);
      if (await ended(scope, opts.stopMs ?? STOP_MS)) continue;
      await run(["/usr/bin/systemctl", "kill", "--signal=SIGKILL", scope.unit]);
      await ended(scope, opts.killMs ?? KILL_MS);
    }
    const containers = await tasksIn(path.join(slice, containersUnit(uid)));
    if (containers) inUse.set(CONTAINERS, (inUse.get(CONTAINERS) ?? 0) + containers);
  };
  const over = Promise.withResolvers<void>();
  const timer = setTimeout(() => {
    late = true;
    over.resolve();
  }, opts.freeMs ?? FREE_MS);
  await Promise.race([work(), over.promise]).finally(() => clearTimeout(timer));
  const still = fullSlice(uid, root);
  if (!still) return null;
  if (still.shared) return new SliceFull(uid, still, ", so this one can't start");
  // Only what holds a fair part of it, in one order: the text stays the same from one try to the next.
  const by = [TASK, DESKTOP, CONTAINERS, HELD, RUNNING, UNREAD].filter((use) => (inUse.get(use) ?? 0) >= SLICE_ROOM);
  return new SliceFull(
    uid,
    still,
    by.length > 0
      ? `, in use by ${by.join(", ")}. It can start again once that ends or this computer restarts`
      : ", and what it left running there didn't end. It can start again once that does or this computer restarts",
  );
}
