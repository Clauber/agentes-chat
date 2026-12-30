import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { containersUnit } from "../../runner/agent-users";
import { type FreeSliceOptions, freeSlice, fullSlice, isTaskWrapper, SliceFull } from "../../runner/full-slice";
import { agentCategorySlice, agentSlice } from "../../runner/service";
import { removeDirs, tempDir } from "./helpers";

const dirs: string[] = [];
afterEach(() => removeDirs(dirs));

const UID = 20001;
const OTHER = 20002;
const RUNNER = 900;
const WRAPPER = ["/usr/bin/bun", "/home/ag/tasks/wrap.mjs", "/home/ag/tasks/t1"];

interface Proc {
  pid: number;
  /** 1: whoever started it is gone. */
  ppid?: number;
  name?: string;
  argv?: string[];
  env?: string[];
}
interface Unit {
  /** Threads and ended processes nobody has read yet count too. */
  tasks: number;
  procs?: Proc[];
  /** What ends it: systemd's stop, only a SIGKILL, or nothing. */
  ends?: "stop" | "kill" | "never";
}

/** A cgroup tree and a /proc in folders, and a `systemctl` that ends the scopes there. */
function computer({ max = 1000 as number | "max", all = "max" as number | "max" } = {}) {
  const root = tempDir("cgroup-");
  const proc = tempDir("proc-");
  dirs.push(root, proc);
  const units = new Map<string, Required<Unit> & { dir: string; uid: number }>();
  const ran: string[] = [];
  const logs: string[] = [];
  const count = () => {
    const total = (uid?: number) =>
      [...units.values()].filter((u) => !uid || u.uid === uid).reduce((n, u) => n + u.tasks, 0);
    for (const uid of [UID, OTHER]) writeFileSync(path.join(root, agentSlice(uid), "pids.current"), `${total(uid)}\n`);
    writeFileSync(path.join(root, "pids.current"), `${total()}\n`);
  };
  writeFileSync(path.join(root, "pids.max"), `${all}\n`);
  for (const uid of [UID, OTHER]) {
    mkdirSync(path.join(root, agentSlice(uid)));
    writeFileSync(path.join(root, agentSlice(uid), "pids.max"), `${max}\n`);
  }
  const addProc = ({ pid, ppid = 1, name = "sleep", argv = [name, "600"], env = [] }: Proc) => {
    const dir = path.join(proc, String(pid));
    mkdirSync(dir);
    writeFileSync(path.join(dir, "stat"), `${pid} (${name}) S ${ppid} ${"0 ".repeat(17)}100 0 0\n`);
    for (const [file, list] of [
      ["cmdline", argv],
      ["environ", env],
    ] as const)
      writeFileSync(path.join(dir, file), list.map((v) => `${v}\0`).join(""));
  };
  const add = (unit: string, u: Unit, { kind, uid = UID }: { kind?: "browser" | "cli"; uid?: number } = {}) => {
    const dir = path.join(root, agentSlice(uid), ...(kind ? [agentCategorySlice(uid, kind)] : []), unit);
    mkdirSync(dir, { recursive: true });
    const { tasks, procs = [], ends = "stop" } = u;
    units.set(unit, { tasks, procs, ends, dir, uid });
    writeFileSync(path.join(dir, "pids.current"), `${tasks}\n`);
    writeFileSync(path.join(dir, "cgroup.procs"), procs.map((p) => `${p.pid}\n`).join(""));
    for (const p of procs) addProc(p);
    count();
    return dir;
  };
  const run = async (argv: string[]) => {
    ran.push(argv.slice(1).join(" "));
    const u = units.get(argv.at(-1) ?? "");
    if (u && (u.ends === "stop" || (u.ends === "kill" && argv[1] === "kill"))) {
      units.delete(argv.at(-1) ?? "");
      rmSync(u.dir, { recursive: true });
      count();
    }
    return 0;
  };
  const free = (over: Partial<FreeSliceOptions> = {}) => {
    const full = fullSlice(UID, root);
    if (!full) throw new Error("the slice has room");
    return freeSlice(new SliceFull(UID, full, ", so its check couldn't run"), {
      kept: () => ({}),
      idle: () => true,
      log: (line) => logs.push(line),
      run,
      root,
      proc,
      runner: RUNNER,
      stopMs: 60,
      killMs: 60,
      ...over,
    });
  };
  return { root, proc, add, addProc, ran, logs, free, left: () => [...units.keys()] };
}

const IN_USE = (by: string) =>
  `Agent ${UID} is at the limit of 1000 processes and threads (agents-${UID}.slice), in use by ${by}. It can start again once that ends or this computer restarts`;

test("a slice is full with under 64 left; no limit, no cgroups or an agent's own room is never full", () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 936 });
  expect(fullSlice(UID, pc.root)).toBeNull();
  pc.add("run-u2.scope", { tasks: 1 });
  expect(fullSlice(UID, pc.root)).toEqual({ slice: `agents-${UID}.slice`, max: 1000, shared: false });
  expect(fullSlice(OTHER, pc.root)).toBeNull();
  expect(fullSlice(UID, path.join(pc.root, "none"))).toBeNull();

  const open = computer({ max: "max" });
  open.add("run-u1.scope", { tasks: 90_000 });
  expect(fullSlice(UID, open.root)).toBeNull();
});

test("an empty scope, whose program has just ended, is left alone: only what makes room is ended", async () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 600, procs: [{ pid: 11 }] });
  pc.add("run-u2.scope", { tasks: 400, procs: [{ pid: 21 }] });
  pc.add("run-u3.scope", { tasks: 0 });
  expect(await pc.free({ kept: () => ({ held: { pids: [11], browser: false, all: false } }) })).toBeNull();
  expect(pc.ran).toEqual(["stop --no-block run-u2.scope"]);
  expect(pc.left()).toEqual(["run-u1.scope", "run-u3.scope"]);
});

test("what the agent left running is ended, the biggest first and only until half the limit is free", async () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 30, procs: [{ pid: 11 }] });
  pc.add("run-u2.scope", {
    tasks: 700,
    procs: [
      { pid: 21, name: "sh" },
      { pid: 22, ppid: 21, name: "node (worker)" },
      { pid: 23, ppid: 21, name: "node (worker)" },
    ],
  });
  pc.add("agentes-cli-20001-7.scope", { tasks: 270, procs: [{ pid: 31 }] }, { kind: "cli" });
  pc.add("run-u9.scope", { tasks: 900, procs: [{ pid: 91 }] }, { uid: OTHER });
  expect(await pc.free()).toBeNull();
  expect(pc.ran).toEqual(["stop --no-block run-u2.scope"]);
  expect(pc.left()).toEqual(["run-u1.scope", "agentes-cli-20001-7.scope", "run-u9.scope"]);
  expect(pc.logs).toEqual([
    `agent ${UID} is at its limit of 1000 processes and threads: ending what it left in run-u2.scope (700 of them, mostly node (worker))`,
  ]);
});

test("leftovers in the AI CLIs' and the browser's slices count too, and one that ignores the stop is killed", async () => {
  const pc = computer();
  pc.add("agentes-cli-20001-7.scope", { tasks: 500, procs: [{ pid: 31 }], ends: "kill" }, { kind: "cli" });
  pc.add("agentes-browser-20001-8.scope", { tasks: 480, procs: [{ pid: 41 }] }, { kind: "browser" });
  expect(await pc.free()).toBeNull();
  expect(pc.ran).toEqual([
    "stop --no-block agentes-cli-20001-7.scope",
    "kill --signal=SIGKILL agentes-cli-20001-7.scope",
  ]);
  expect(pc.left()).toEqual(["agentes-browser-20001-8.scope"]);
});

test("a scope with a running task, a live desktop, a container, a kept program or a child of the runner stays whole", async () => {
  const desktop = { pids: [51, 52], display: 20 };
  const held = { pids: [61], browser: false, all: false };
  const cases: [string, Proc[]][] = [
    ["a background task", [{ pid: 11 }, { pid: 12, argv: WRAPPER }]],
    ["a background task", [{ pid: 13, argv: ["/opt/agentes-runner", "task-wrapper", "/home/ag/tasks/t1"] }]],
    ["its desktop", [{ pid: 52 }]],
    // Started from the desktop's session, or by hand on its display.
    ["its desktop", [{ pid: 14, ppid: 52 }]],
    ["its desktop", [{ pid: 15, env: ["HOME=/home/ag", "DISPLAY=:20.0"] }]],
    ["its containers", [{ pid: 16, name: "conmon" }]],
    ["something it asked to keep running", [{ pid: 61 }]],
    ["something it asked to keep running", [{ pid: 17, ppid: 61 }]],
    ["something the runner runs for it", [{ pid: 18, ppid: RUNNER }]],
  ];
  for (const [by, procs] of cases) {
    const pc = computer();
    pc.add("run-u1.scope", { tasks: 600, procs });
    pc.add("run-u2.scope", { tasks: 400, procs: [{ pid: 99, env: ["DISPLAY=:2", "DISPLAY=:200"] }] });
    // The rest of the family, in scopes of their own.
    for (const pid of [51, 52, 61, RUNNER]) if (!procs.some((p) => p.pid === pid)) pc.addProc({ pid });
    expect(await pc.free({ kept: () => ({ desktop, held }) })).toBeNull();
    expect(pc.left()).toEqual(["run-u1.scope"]);

    // Alone in there, it is what fills it: said, and nothing ended.
    const alone = computer();
    alone.add("run-u1.scope", { tasks: 1000, procs });
    for (const pid of [51, 52, 61, RUNNER]) if (!procs.some((p) => p.pid === pid)) alone.addProc({ pid });
    expect((await alone.free({ kept: () => ({ desktop, held }) }))?.message).toBe(IN_USE(by));
    expect(alone.ran).toEqual([]);
  }
});

test("a hold on the browser keeps the browser's scopes, one on a time alone keeps them all", async () => {
  for (const [held, left] of [
    [{ pids: [], browser: true, all: false }, ["agentes-browser-20001-8.scope"]],
    [{ pids: [], browser: false, all: true }, ["agentes-browser-20001-8.scope", "run-u1.scope"]],
  ] as const) {
    const pc = computer();
    pc.add("agentes-browser-20001-8.scope", { tasks: 550, procs: [{ pid: 41 }] }, { kind: "browser" });
    pc.add("run-u1.scope", { tasks: 450, procs: [{ pid: 11 }] });
    const still = await pc.free({ kept: () => ({ held: { ...held, pids: [] } }) });
    expect(pc.left()).toEqual([...left]);
    expect(still?.message).toBe(left.length === 2 ? IN_USE("something it asked to keep running") : undefined);
  }
});

test("the containers' service and a hold's own lock are never ended, whatever they count", async () => {
  const pc = computer();
  pc.add(containersUnit(UID), { tasks: 800, procs: [{ pid: 71 }] });
  pc.add("agentes-keep-0193f6b4-1111-7000-8000-000000000001.scope", { tasks: 140, procs: [{ pid: 72 }] });
  pc.add("run-u1.scope", { tasks: 3, procs: [{ pid: 11 }] });
  expect((await pc.free())?.message).toBe(IN_USE("its containers"));
  expect(pc.ran).toEqual([]);
  // With enough left running beside them, that makes the room.
  const more = computer();
  more.add(containersUnit(UID), { tasks: 800, procs: [{ pid: 71 }] });
  more.add("run-u1.scope", { tasks: 150, procs: [{ pid: 11 }] });
  expect(await more.free()).toBeNull();
  expect(more.left()).toEqual([containersUnit(UID)]);
});

test("a small program left running isn't ended when that makes no room", async () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 950, procs: [{ pid: 12, argv: WRAPPER }] });
  pc.add("run-u2.scope", { tasks: 30, procs: [{ pid: 11 }] });
  expect((await pc.free())?.message).toBe(IN_USE("a background task"));
  expect(pc.ran).toEqual([]);
});

test("what fills it is named in one order and without the small ones, so the same state reads the same", async () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 500, procs: [{ pid: 52 }] });
  pc.add("run-u2.scope", { tasks: 450, procs: [{ pid: 12, argv: WRAPPER }] });
  pc.add("run-u3.scope", { tasks: 40, procs: [{ pid: 13, name: "conmon" }] });
  const kept = () => ({ desktop: { pids: [52], display: 20 } });
  expect((await pc.free({ kept }))?.message).toBe(IN_USE("a background task, its desktop"));
  expect(pc.ran).toEqual([]);
});

test("a scope that can't be read isn't ended", async () => {
  const pc = computer();
  const dir = pc.add("run-u1.scope", { tasks: 1000, procs: [{ pid: 11 }] });
  // Reading a folder fails, for root too.
  rmSync(path.join(dir, "cgroup.procs"));
  mkdirSync(path.join(dir, "cgroup.procs"));
  expect((await pc.free())?.message).toBe(IN_USE("programs that couldn't be checked"));
  expect(pc.ran).toEqual([]);
});

test("nothing is ended once the agent's worker runs again", async () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 500, procs: [{ pid: 11 }] });
  pc.add("run-u2.scope", { tasks: 480, procs: [{ pid: 12 }], ends: "never" });
  let looks = 0;
  // It starts while the first scope ends.
  const still = await pc.free({ idle: () => ++looks < 2, kept: () => ({}) });
  expect(still).toBeNull();
  expect(pc.ran).toEqual(["stop --no-block run-u1.scope"]);

  const running = computer();
  running.add("run-u1.scope", { tasks: 1000, procs: [{ pid: 11 }] });
  expect(await running.free({ idle: () => false })).toBeInstanceOf(SliceFull);
  expect(running.ran).toEqual([]);
});

test("what doesn't end even killed is said, within the time a start waits", async () => {
  const pc = computer();
  pc.add("run-u1.scope", { tasks: 1000, procs: [{ pid: 11 }], ends: "never" });
  const why = `Agent ${UID} is at the limit of 1000 processes and threads (agents-${UID}.slice), and what it left running there didn't end. It can start again once that does or this computer restarts`;
  expect((await pc.free())?.message).toBe(why);
  expect(pc.ran).toHaveLength(2);

  const slow = computer();
  slow.add("run-u1.scope", { tasks: 1000, procs: [{ pid: 11 }] });
  const started = Date.now();
  expect((await slow.free({ freeMs: 50, run: () => new Promise(() => {}) }))?.message).toBe(why);
  expect(Date.now() - started).toBeLessThan(5000);
});

test("the agents' shared limit: nothing is ended, since another agent may be what fills it, and it is said", async () => {
  const pc = computer({ all: 1500 });
  pc.add("run-u1.scope", { tasks: 600, procs: [{ pid: 11 }] });
  pc.add("run-u9.scope", { tasks: 890, procs: [{ pid: 91 }] }, { uid: OTHER });
  const still = await pc.free();
  expect(still?.message).toBe(
    "The agents on this computer are together at the limit of 1500 processes and threads (agents.slice), so its check couldn't run",
  );
  expect(pc.ran).toEqual([]);

  // Its own slice is freed, and the shared one is still full.
  const both = computer({ max: 1000, all: 1500 });
  both.add("run-u1.scope", { tasks: 40, procs: [{ pid: 11 }] });
  both.add("run-u2.scope", { tasks: 940, procs: [{ pid: 12 }] });
  both.add("run-u9.scope", { tasks: 1460, procs: [{ pid: 91 }] }, { uid: OTHER });
  expect((await both.free())?.message).toBe(
    "The agents on this computer are together at the limit of 1500 processes and threads (agents.slice), so this one can't start",
  );
  expect(both.left()).toEqual(["run-u1.scope", "run-u9.scope"]);
});

test("only a task's wrapper reads as one", () => {
  expect(isTaskWrapper(WRAPPER)).toBe(true);
  expect(isTaskWrapper(["/opt/agentes-runner", "task-wrapper", "/home/ag/tasks/t1"])).toBe(true);
  expect(isTaskWrapper(["vim", "wrap.mjs"])).toBe(false);
  expect(isTaskWrapper(["node", "server.mjs", "/srv"])).toBe(false);
  expect(isTaskWrapper([])).toBe(false);
});

test.if(process.platform === "linux")("this computer's own /proc reads as the fakes here do", async () => {
  const pc = computer();
  const child = Bun.spawn(["sleep", "30"], { env: { ...process.env, DISPLAY: ":20" } });
  try {
    // The child still has the parent's image until its exec.
    while (!readFileSync(`/proc/${child.pid}/cmdline`, "utf8").startsWith("sleep")) await Bun.sleep(5);
    const dir = pc.add("run-u1.scope", { tasks: 1000 });
    writeFileSync(path.join(dir, "cgroup.procs"), `${child.pid}\n`);
    const at = { proc: "/proc", runner: 2 ** 30 };
    const desktop = { pids: [2 ** 30], display: 20 };
    expect((await pc.free({ ...at, kept: () => ({ desktop }) }))?.message).toBe(IN_USE("its desktop"));
    expect((await pc.free({ ...at, runner: process.pid }))?.message).toBe(IN_USE("something the runner runs for it"));
    expect(await pc.free(at)).toBeNull();
    expect(pc.logs.at(-1)).toContain("mostly sleep");
  } finally {
    child.kill();
  }
});
