import { describe, expect, test } from "bun:test";
import type { EndedTask } from "@agenteschat/client";
import type { WorkItem } from "@agenteschat/client/lib/working";
import {
  atWorkIds,
  cardNow,
  STEPS_MOST,
  STRIP_MOST,
  stepsOf,
  stripAgents,
  windowOf,
} from "../../src/features/agents/at-work";
import type { TeamState } from "../../src/features/agents/team-list";
import { cardSeen, workCardFacts } from "../../src/features/agents/work-card";
import type { WaitingItem } from "../../src/features/chats/waiting";
import { at, managedTask, pausedWithAllWait, translator } from "./fixtures";

const work = (agentId: string, minutes: number, over: Partial<WorkItem> = {}): WorkItem => ({
  key: `r:${agentId}-run`,
  agentId,
  kind: "run",
  what: null,
  channelId: "c1",
  threadId: null,
  where: { kind: "channel", name: "sales" },
  missionId: null,
  plan: null,
  since: at(minutes),
  waiting: false,
  forAgentId: null,
  messageId: null,
  ...over,
});
const works = (w: WorkItem): TeamState => ({ kind: "works", work: w, since: w.since });
const tool = (name: string, detail: string | null = null) => ({
  tool: name,
  detail,
  connector: null,
  service: null,
  serviceIcon: null,
  at: at(0),
});

describe("the strip's cards", () => {
  test("missions, then the newest runs, then work I don't read, routines last", () => {
    const items = [work("mia", 90, { kind: "mission", key: "m:1" }), work("ana", 1), work("bento", 9)];
    const states = new Map<string, TeamState>([
      ["routine", { kind: "routine", since: at(1), what: null }],
      ["bento", works(items[2] as WorkItem)],
      ["unread", { kind: "works", work: null, since: at(0) }],
      ["ana", works(items[1] as WorkItem)],
      ["mia", works(items[0] as WorkItem)],
      ["free", { kind: "free" }],
    ]);
    expect(atWorkIds(states, items)).toEqual(["mia", "ana", "bento", "unread", "routine"]);
  });

  test("while it is looked at a card stays, who starts comes in at the end, and no strip appears", () => {
    expect(stripAgents(["ana", "bento"], null)).toEqual(["ana", "bento"]);
    // Ana ended and Caio started, the newest of all: nothing moves, he comes in last.
    expect(stripAgents(["caio", "bento"], ["ana", "bento"])).toEqual(["ana", "bento", "caio"]);
    expect(stripAgents(["ana"], [])).toEqual([]);
    // Looked at again, it is who works now.
    expect(stripAgents(["caio", "bento"], null)).toEqual(["caio", "bento"]);
    const many = Array.from({ length: STRIP_MOST + 3 }, (_, i) => `a${i}`);
    expect(stripAgents(many, null)).toHaveLength(STRIP_MOST);
    expect(stripAgents(many, many.slice(0, 7))).toEqual(many.slice(0, STRIP_MOST));
  });
});

describe("how a card's agent stands", () => {
  const run = work("ana", 12);
  const task = managedTask({ runId: "ana-run", agentId: "ana", startedAt: at(12) });
  const ended = (over: Partial<EndedTask> = {}): EndedTask =>
    ({ ...task, status: "done", finishedAt: at(0), stoppedBy: null, ...over }) as unknown as EndedTask;
  const seen = { task, what: "Checking the prices", page: null };

  test("at work with its own task, whatever else it has on", () => {
    const other = managedTask({ runId: "other", agentId: "ana", startedAt: at(1) });
    const now = cardNow("ana", works(run), { tasks: [other, task], ended: [] }, null);
    expect(now).toMatchObject({ stand: { kind: "on", since: at(12) }, tasks: 2 });
    expect(now.task?.runId).toBe("ana-run");
    // A mission's is the run in its thread; a routine's, the one in the background.
    const inThread = managedTask({ runId: "x", agentId: "ana", threadId: "t1" });
    const mission = works(work("ana", 90, { kind: "mission", key: "m:1", threadId: "t1" }));
    expect(cardNow("ana", mission, { tasks: [other, inThread], ended: [] }, null).task?.runId).toBe("x");
    const routine = managedTask({ runId: "nightly", agentId: "ana", background: true, startedAt: at(20) });
    const out: TeamState = { kind: "routine", since: at(20), what: null };
    expect(cardNow("ana", out, { tasks: [other, routine], ended: [] }, null).task?.runId).toBe("nightly");
    // Before the manager's first answer there is no task yet, and it is at work all the same.
    expect(cardNow("ana", works(run), undefined, null)).toEqual({
      stand: { kind: "on", since: at(12) },
      task: null,
      tasks: 0,
    });
  });

  test("one that stopped is still at work until the manager says how it ended", () => {
    const free: TeamState = { kind: "free" };
    expect(cardNow("ana", free, { tasks: [task], ended: [] }, seen).stand.kind).toBe("on");
    expect(cardNow("ana", free, { tasks: [], ended: [ended()] }, seen)).toMatchObject({
      stand: { kind: "ended", end: { status: "done" } },
      // What it was on stays under its name.
      task: { runId: "ana-run" },
    });
    expect(cardNow("ana", free, { tasks: [], ended: [] }, seen).stand.kind).toBe("off");
    // Its run waits for somebody else's ok.
    const held = managedTask({
      ...task,
      status: "waiting_approval",
      work: { state: "approval", since: at(1), card: null },
    });
    expect(cardNow("ana", { kind: "waits" }, { tasks: [held], ended: [] }, seen).stand.kind).toBe("held");
    const asks: TeamState = { kind: "asks", wait: "approval", title: "x", more: 0, since: null, item: null };
    expect(cardNow("ana", asks, { tasks: [], ended: [ended()] }, seen).stand.kind).toBe("asks");
  });
});

describe("what a card says", async () => {
  const ctx = {
    t: await translator("en"),
    locale: "en",
    now: Date.parse(at(0)),
    meId: "me",
    agentName: () => undefined,
  };
  const ana = { id: "ana", name: "Ana" };
  const run = work("ana", 12, { what: "Prices" });
  const task = managedTask({
    runId: "ana-run",
    agentId: "ana",
    label: "Check the prices",
    steps: 4,
    now: tool("browser_open", "shop.example/cart"),
  });
  const card = (
    state: TeamState,
    tasks = [task],
    ended: EndedTask[] = [],
    seen = null as ReturnType<typeof cardSeen>,
  ) => {
    const now = cardNow("ana", state, { tasks, ended }, seen);
    const facts = workCardFacts(ana, now, { state, seen, says: null }, ctx);
    return { facts, seen: cardSeen(now, facts, seen) };
  };

  test("at work: how long, what on, what it has open and its steps; a press opens that work", () => {
    const { facts } = card(works(run));
    expect(facts).toMatchObject({
      stands: "12 min ago",
      what: "Check the prices",
      window: { kind: "page", address: "shop.example/cart" },
      steps: { done: 4, now: true, rest: 0 },
      opens: "/task-manager/ana-run",
    });
    expect(facts.said).toContain("shop.example/cart");
    // Its own words say more than the task's, and several things at once say how many.
    const now = cardNow(
      "ana",
      works(run),
      { tasks: [task, managedTask({ runId: "2", agentId: "ana" })], ended: [] },
      null,
    );
    const saying = (text: string, own: boolean) =>
      workCardFacts(ana, now, { state: works(run), seen: null, says: { text, own } }, ctx);
    expect(saying("Comparing shops", true)).toMatchObject({
      what: "Comparing shops",
      stands: "12 min ago · 2 tasks",
      opens: "/agent-tasks/ana",
    });
    // The line picked for its run says less than the task's name.
    expect(saying("Browsing the web", false).what).toBe("Check the prices");
    // Out on a routine, its card says it before the task manager's first answer, as its row does.
    const out: TeamState = { kind: "routine", since: at(3), what: "Low stock" };
    const early = cardNow("ana", out, undefined, null);
    expect(workCardFacts(ana, early, { state: out, seen: null, says: { text: "Coding", own: false } }, ctx).what).toBe(
      "Low stock",
    );
  });

  test("its run ends under one's eyes: the same words, how it went, and the press opens what it said", () => {
    const first = card(works(run));
    const done = { ...task, status: "done", finishedAt: at(0), stoppedBy: null } as unknown as EndedTask;
    const { facts } = card({ kind: "free" }, [], [done], first.seen);
    expect(facts).toMatchObject({
      stands: "Done",
      what: "Check the prices",
      on: false,
      steps: { done: 4, now: false, rest: 0 },
      opens: "/chat/c1",
    });
    const stopped = { ...done, status: "canceled", stoppedBy: { userId: "me", name: "Me" } } as EndedTask;
    expect(card({ kind: "free" }, [], [stopped], first.seen).facts.stands).toBe("You stopped it");
  });

  test("an admin pauses every agent under one's eyes: the same words, Paused", () => {
    const held = managedTask({
      ...task,
      status: "waiting_input",
      held: "computer_busy",
      work: null,
      wait: pausedWithAllWait,
    });
    const { facts } = card({ kind: "free" }, [held], [], card(works(run)).seen);
    expect(facts).toMatchObject({ stands: "Paused", what: "Check the prices", on: false, calls: false });
  });

  test("it comes to wait on me: what it asks, and the press opens that", () => {
    const item: WaitingItem = {
      key: "a:1",
      kind: "approval",
      agentId: "ana",
      title: "send an email",
      createdAt: at(1),
      expiresAt: null,
      weight: 1,
      href: "/approval/1",
      channelId: "c1",
      threadId: null,
      missionId: null,
    };
    const asks: TeamState = { kind: "asks", wait: "approval", title: item.title, more: 0, since: null, item };
    const { facts } = card(asks, [], [], card(works(run)).seen);
    expect(facts).toMatchObject({ calls: true, what: "Send an email", opens: "/approval/1", on: false });
  });

  test("before the manager knows of it, the card says what the conversation knows", () => {
    expect(card(works(run), []).facts).toMatchObject({
      what: "Prices",
      doing: "Thinking",
      window: { kind: "desk", activity: null },
      opens: "/chat/c1",
    });
  });
});

describe("what a card's window shows", () => {
  test("its browser at its address, its terminal at its command, its screen, or what it has on the desk", () => {
    const at = (now: ReturnType<typeof tool> | null, brain: "model" | "codex" = "model") =>
      windowOf(managedTask({ now, brain }), "shop.example");
    expect(at(tool("browser_open", "news.example/today"))).toEqual({ kind: "page", address: "news.example/today" });
    // A click says no address: the page it was on.
    expect(at(tool("browser_do"))).toEqual({ kind: "page", address: "shop.example" });
    expect(at(tool("run_code", "python"))).toMatchObject({ kind: "terminal", command: "python" });
    expect(at(tool("desktop_do"))).toEqual({ kind: "screen" });
    expect(at(tool("create_issue", "Fix the login"))).toMatchObject({ kind: "desk", detail: "Fix the login" });
    // Codex's own turn shows what it has open.
    expect(at(tool("browser_open", "news.example"), "codex").kind).toBe("page");
    expect(at(null)).toEqual({ kind: "desk", activity: null, detail: null });
    expect(windowOf(null, "shop.example").kind).toBe("desk");
  });
});

describe("its steps in pixels", () => {
  const steps = (done: number, total: number, going = true) => stepsOf({ plan: { done, total }, calls: 9, going });

  test("a plan's own steps: done, the one it is on, and what is left", () => {
    expect(steps(3, 7)).toEqual({ done: 3, now: true, rest: 3 });
    expect(steps(0, 4)).toEqual({ done: 0, now: true, rest: 3 });
    expect(steps(7, 7)).toEqual({ done: 7, now: false, rest: 0 });
    // Stopped halfway: nothing beats, what was left stays left.
    expect(steps(3, 7, false)).toEqual({ done: 3, now: false, rest: 4 });
  });

  test("a longer plan is drawn to scale, never as none done nor as all of it", () => {
    for (const [done, total] of [
      [0, 40],
      [1, 40],
      [20, 40],
      [39, 40],
    ] as const) {
      const s = steps(done, total);
      expect(s.done + 1 + s.rest).toBe(STEPS_MOST);
      expect(s.done > 0).toBe(done > 0);
      expect(s.now).toBe(true);
    }
    expect(steps(20, 40).done).toBeGreaterThan(steps(8, 40).done);
  });

  test("with no plan, a square for each tool it used and none for what nobody knows is left", () => {
    expect(stepsOf({ plan: null, calls: 5, going: true })).toEqual({ done: 5, now: true, rest: 0 });
    expect(stepsOf({ plan: null, calls: 300, going: true })).toEqual({ done: STEPS_MOST - 1, now: true, rest: 0 });
    // It answered with no tool at all: done, so one square.
    expect(stepsOf({ plan: null, calls: 0, going: false, finished: true })).toEqual({ done: 1, now: false, rest: 0 });
  });
});
