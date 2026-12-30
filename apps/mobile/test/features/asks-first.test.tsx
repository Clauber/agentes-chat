import { expect, test } from "bun:test";
import type {
  ApiClient,
  CodeSession,
  ComputerDevice,
  Issue,
  ManagedTask,
  Memory,
  PhoneDevice,
  QueuePurpose,
  Routine,
  UsageQueueRow,
  WorkView,
} from "@agenteschat/client";
import type { ConnectedItem } from "@agenteschat/client/lib/connected";
import { act, type ReactNode } from "react";
import { fakeDevicesOf, fakeMachinesOf } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  meWithRole,
  on,
  press,
  seedState,
  settle,
  show,
  words,
} from "../render";
import { longWork, managedTask, message, notification } from "./fixtures";

const { MemoryFix } = await import("../../src/features/agents/MemoryFix");
const { UsagePauseCard } = await import("../../src/features/ai/UsagePauseCard");
const { RowPartContext } = await import("../../src/features/chat/look");
const { MessageWorkLine, RoutineRunBubble } = await import("../../src/features/chat/WorkLine");
const { PeopleScreen } = await import("../../src/features/coding/PeopleScreen");
const { RoutineRow: ConnectRoutineRow } = await import("../../src/features/connectors/RoutineRow");
const { DeviceNoticeActions } = await import("../../src/features/devices/notices");
const { PhoneScreen } = await import("../../src/features/devices/PhoneScreen");
const { ProxyScreen } = await import("../../src/features/devices/ProxySection");
const { IssueScreen } = await import("../../src/features/issues/IssueScreen");
const { QueueSheet } = await import("../../src/features/queue/QueueSheet");
const { UsageQueueSheet } = await import("../../src/features/queue/UsageQueueSheet");
const { RoutineForm } = await import("../../src/features/routines/RoutineForm");
const { RoutineScreen } = await import("../../src/features/routines/RoutineScreen");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");
const { AgentTasksScreen } = await import("../../src/features/task-manager/AgentTasksScreen");
const { TaskScreen } = await import("../../src/features/task-manager/TaskScreen");

const AT = new Date().toISOString();
const inSheet = (ui: ReactNode) => <SheetHostProvider>{ui}</SheetHostProvider>;

/** The seed's own answer to this read, with these changes. */
const running =
  (over: Partial<NonNullable<Issue["work"]>> = {}) =>
  (api: ApiClient) => {
    const { get } = api.issues;
    api.issues = {
      ...api.issues,
      get: async (...args) => {
        const issue: Issue = await get(...args);
        return { ...issue, work: issue.work && { ...issue.work, runId: "r1", ...over } };
      },
    };
  };
const routineIs = (over: Partial<Routine>) => (api: ApiClient) => {
  const { list } = api.routines;
  api.routines = { ...api.routines, list: async (org) => (await list(org)).map((r) => ({ ...r, ...over, id: "rt" })) };
};
const queued = (purpose: QueuePurpose) => (api: ApiClient) => {
  const machines = fakeMachinesOf.get(api);
  const where = { channelId: ENG_ID, threadId: null };
  const turn = { runId: "r1", agentId: ADA_ID, purpose, where };
  machines?.pair({ id: "m1", name: "Studio" });
  machines?.setQueue({
    machineId: "m1",
    name: "Studio",
    working: [{ ...turn, startedAt: AT, estimatedEndAt: null, canStop: true }],
    waiting: [],
  });
};
const PERSON = { kind: "person", userId: "u-joao" } as const;
const session = { id: "s1", channelId: ENG_ID, agentId: ADA_ID, createdBy: "u-walter", worktree: { state: "ready" } };
const coding =
  (over: Partial<CodeSession> = {}) =>
  (api: ApiClient) => {
    api.code = { ...api.code, get: async () => ({ ...session, ...over }) as CodeSession };
  };
const phoneInUse = (api: ApiClient) => {
  const phone = {
    id: "p1",
    platform: "android",
    phoneKind: "device",
    name: "Pixel 8",
    description: "",
    model: "Pixel 8",
    osVersion: "16",
    hostMachineId: "m1",
    ownerUserId: "u-walter",
    audience: { mode: "owner", userIds: [], roleIds: [] },
    status: { kind: "in_use", agentId: ADA_ID, agentName: "Ada", userId: null, userName: null, since: AT },
    transport: "usb",
    lastSeenAt: AT,
    mayUse: true,
    mayManage: true,
  } as PhoneDevice;
  const computer = { id: "m1", machineKind: "connected", name: "Studio", status: { kind: "ready" }, phones: [phone] };
  fakeDevicesOf.get(api)?.set({ devices: [computer as unknown as ComputerDevice], requests: [] });
};
const waitingRun = { runId: "r1", agentId: ADA_ID, forUserId: "u-walter", percent: 96, plan: "Claude", window: "week" };
const paused = message({
  id: "m1",
  channelId: ENG_ID,
  author: { type: "agent", id: ADA_ID },
  meta: { actionCard: { kind: "usage_paused", state: "paused", ...waitingRun } },
});
const inUse = notification({ id: "n1", kind: "device.in_use", source: { phoneId: "p1", label: "Pixel 8" } } as never);
const memory = { id: "k1", agentId: ADA_ID, text: "Invoices go out on Mondays" } as Memory;
const task = (over: Partial<ManagedTask>) => managedTask({ agentId: ADA_ID, channelId: ENG_ID, ...over });
const tasks =
  (...list: ManagedTask[]) =>
  (state: FakeState) => {
    state.taskManager = { tasks: list, ended: [], activity: {} };
  };
const usageLine = (state: FakeState) => {
  const row = { runId: "r1", kind: "conversation", channelId: ENG_ID, channelName: "eng", channelKind: "channel" };
  const asks = { askers: ["u-walter"], since: AT, after: { count: 0, names: [] }, state: "queued", mayStop: true };
  const rows = [{ ...row, ...asks, threadId: null, messageId: "m1", title: null } as UsageQueueRow];
  const line = { agentId: ADA_ID, reason: "plan" as const, plan: "Claude", resetsAt: null, sharedWith: [], hidden: 0 };
  state.usageQueues = { [ADA_ID]: { ...line, rows, mayStopAll: true, closed: [] } };
};
const inMessage = (work: WorkView) => (
  <RowPartContext.Provider value={0}>
    <MessageWorkLine message={{ ...message({ id: "m1", channelId: ENG_ID }), longWork: work }} />
  </RowPartContext.Provider>
);
const fix = (
  <MemoryFix memory={memory} agentId={ADA_ID} agentName="Ada" g="" source="" onSee={undefined} onDone={() => {}} />
);

interface Ask {
  ui: ReactNode;
  seed?: (state: FakeState) => void;
  server?: (api: ApiClient) => void;
  /** What is changed before, once. */
  begins?: string[];
  /** What is pressed, one after the other, to be asked. */
  press: (string | RegExp)[];
  title: string;
  /** What it says happens, where that is what tells two questions apart. */
  says?: string;
  /** The way out's word, where what happens is itself a cancel. */
  keep?: string;
  /** What the alert's button that goes on says. */
  yes: string;
  /** What goes to the server once agreed. */
  method: string;
  sent: unknown[][];
}
const stop = { yes: "Stop", method: "agents.cancelRun", sent: [["r1"]] };
/** A task's stop: the agents it asked stop with it. */
const stopTask = { ...stop, sent: [["r1", undefined, true]] };
/** A routine's run ends with nothing posted, so no Continue brings it back. */
const FINAL = "Ada stops now. This run can't be continued.";
const DIGEST = { background: true, routine: { id: "rt", name: "Morning digest" } };

const ASKS: [string, Ask][] = [
  [
    "cancelling a task",
    {
      ui: <IssueScreen number={129} />,
      press: ["More options", "Cancel task"],
      title: "Cancel task #129?",
      keep: "Back",
      yes: "Cancel task",
      method: "issues.update",
      sent: [[expect.any(String), { status: "canceled" }]],
    },
  ],
  [
    "deleting a task",
    {
      ui: <IssueScreen number={129} />,
      press: ["More options", "Delete task"],
      title: "Delete task #129?",
      yes: "Delete",
      method: "issues.delete",
      sent: [[expect.any(String)]],
    },
  ],
  [
    "not running what waits for a limit",
    {
      ...stop,
      ui: inSheet(<UsagePauseCard message={paused} />),
      press: ["More options", "Don't run it"],
      title: "Don't run this request?",
      yes: "Don't run it",
    },
  ],
  [
    "not running one request of an agent's line",
    {
      ...stop,
      ui: inSheet(<UsageQueueSheet agentId={ADA_ID} />),
      seed: usageLine,
      press: ["Don't run it"],
      title: "Don't run this request?",
      yes: "Don't run it",
    },
  ],
  [
    "dropping an agent's whole line",
    {
      ui: inSheet(<UsageQueueSheet agentId={ADA_ID} />),
      seed: usageLine,
      press: ["Don't run any"],
      title: "Don't run this one?",
      yes: "Yes, don't run",
      method: "agents.cancelUsageQueue",
      sent: [[ADA_ID]],
    },
  ],
  [
    "taking someone out of a code session",
    {
      ui: <PeopleScreen sessionId="s1" />,
      server: coding(),
      press: [/João/],
      title: "Take João out of the session?",
      yes: "Take out",
      method: "chat.removeMember",
      sent: [[ENG_ID, { userId: "u-joao" }]],
    },
  ],
  [
    "leaving a code session",
    {
      ui: <PeopleScreen sessionId="s1" />,
      server: coding({ createdBy: "u-joao" }),
      press: [/Leave/],
      title: "Leave the session?",
      yes: "Leave",
      method: "chat.removeMember",
      sent: [[ENG_ID, { userId: "u-walter" }]],
    },
  ],
  [
    "removing the agents' proxy",
    {
      ui: <ProxyScreen machineId={null} />,
      server: (api) => {
        const workspace = { label: "socks5://proxy.example.com:1080", hasAuth: true };
        Object.assign(api, { agentProxies: { list: async () => ({ workspace, computers: {} }) } });
      },
      press: ["Remove proxy"],
      title: "Remove the proxy?",
      yes: "Remove",
      method: "agentProxies.remove",
      sent: [[null]],
    },
  ],
  [
    "forgetting a memory",
    {
      ui: fix,
      press: ["Forget this"],
      title: "Forget this?",
      yes: "Forget",
      method: "memory.setArchived",
      sent: [["k1", true]],
    },
  ],
  [
    "stopping every task of an agent, by how many",
    {
      ...stop,
      ui: <AgentTasksScreen agentId={ADA_ID} from={null} />,
      seed: tasks(task({}), task({ runId: "r2", label: "Send the report" }), task({ runId: "r3", canStop: false })),
      press: ["Stop all 2 tasks"],
      title: "Stop Ada's 2 tasks?",
      yes: "Stop 2",
      sent: [
        ["r1", undefined, undefined],
        ["r2", undefined, undefined],
      ],
    },
  ],
  [
    "stopping a task that asked other agents",
    {
      ...stopTask,
      ui: <TaskScreen runId="r1" />,
      seed: tasks(task({ helpers: 2 })),
      press: ["Stop task"],
      title: "Stop Ada and 2 helpers?",
      yes: "Stop 3",
    },
  ],
  [
    "stopping a run in a computer's line that asked other agents",
    {
      ...stopTask,
      ui: inSheet(<QueueSheet machineId="m1" />),
      seed: tasks(task({ helpers: 1 })),
      server: queued(PERSON),
      press: ["Stop"],
      title: "Stop Ada and 1 helper?",
      yes: "Stop 2",
    },
  ],
  [
    "not running a routine's run that waits for a limit",
    {
      ui: <RoutineScreen id="rt" />,
      server: routineIs({ name: "Morning digest", state: "usage_paused" }),
      press: ["Don't run it"],
      title: "Don't run this request?",
      yes: "Don't run it",
      method: "routines.stop",
      sent: [["rt"]],
    },
  ],
  [
    "stopping a routine's run from the conversation it started in",
    {
      ui: <RoutineRunBubble routineRef={{ routineId: "rt", runId: "run" }} />,
      server: routineIs({
        name: "Morning digest",
        agentId: ADA_ID,
        recentRuns: [{ id: "run", status: "running", at: AT } as Routine["recentRuns"][number]],
      }),
      press: ["Stop"],
      title: "Stop “Morning digest”?",
      says: FINAL,
      yes: "Stop",
      method: "routines.stop",
      sent: [["rt"]],
    },
  ],
  [
    "stopping a routine's run on its task's screen",
    {
      ...stopTask,
      ui: <TaskScreen runId="r1" />,
      seed: tasks(task(DIGEST)),
      press: ["Stop task"],
      title: "Stop “Morning digest”?",
      says: FINAL,
    },
  ],
  [
    "stopping a routine's run that asked other agents",
    {
      ...stopTask,
      ui: <TaskScreen runId="r1" />,
      seed: tasks(task({ ...DIGEST, helpers: 2 })),
      press: ["Stop task"],
      title: "Stop Ada and 2 helpers?",
      says: FINAL,
      yes: "Stop 3",
    },
  ],
  [
    "not running a routine's task that waits for a limit",
    {
      ...stopTask,
      ui: <TaskScreen runId="r1" />,
      seed: tasks(task({ ...DIGEST, status: "waiting_input", held: "plan" })),
      press: ["Stop task"],
      title: "Don't run this request?",
      yes: "Don't run it",
    },
  ],
  [
    "stopping a routine's run in a computer's line",
    {
      ...stopTask,
      ui: inSheet(<QueueSheet machineId="m1" />),
      server: queued({ kind: "routine" }),
      press: ["Stop"],
      title: "Stop this routine's run?",
      says: FINAL,
    },
  ],
  [
    "stopping a routine's run that works in a conversation, in a computer's line",
    {
      ...stopTask,
      ui: inSheet(<QueueSheet machineId="m1" />),
      seed: tasks(task({})),
      server: queued({ kind: "routine" }),
      press: ["Stop"],
      title: "Stop this routine's run?",
      says: FINAL,
    },
  ],
  [
    "stopping a run in the background whose routine isn't known",
    {
      ...stopTask,
      ui: <TaskScreen runId="r1" />,
      seed: tasks(task({ background: true, label: "Nightly import" })),
      press: ["Stop task"],
      title: "Stop “Nightly import”?",
      says: FINAL,
    },
  ],
  [
    "stopping a routine's run from the menu of the task it works on",
    {
      ...stop,
      ui: <IssueScreen number={129} />,
      server: running({ background: true }),
      press: ["More options", "Stop"],
      title: "Stop this routine's run?",
      says: FINAL,
    },
  ],
  [
    "pausing a routine that is running",
    {
      ui: <RoutineScreen id="rt" />,
      server: routineIs({ name: "Morning digest", state: "running" }),
      press: ["Active"],
      title: "Pause “Morning digest”?",
      yes: "Pause",
      method: "routines.setActive",
      sent: [["rt", false]],
    },
  ],
  [
    "pausing the running routine an app brought",
    {
      ui: <ConnectRoutineRow item={{ def: { id: "github" } } as ConnectedItem} />,
      server: routineIs({ name: "PRs waiting for review", state: "running" }),
      press: ["Tell me which PRs are waiting for review"],
      title: "Pause “PRs waiting for review”?",
      yes: "Pause",
      method: "routines.setActive",
      sent: [["rt", false]],
    },
  ],
  [
    "saving a routine as paused while it runs",
    {
      ui: <RoutineForm editId="rt" />,
      server: routineIs({ name: "Morning digest", state: "running" }),
      press: ["Save"],
      begins: ["Active"],
      title: "Pause “Morning digest”?",
      yes: "Pause",
      method: "routines.update",
      sent: [["rt", { active: false }]],
    },
  ],
  [
    "stopping a routine's run",
    {
      ui: <RoutineScreen id="rt" />,
      server: routineIs({ name: "Morning digest", state: "running" }),
      press: ["Stop"],
      title: "Stop “Morning digest”?",
      yes: "Stop",
      method: "routines.stop",
      sent: [["rt"]],
    },
  ],
  [
    "stopping who uses a phone, on its page",
    {
      ui: <PhoneScreen phoneId="p1" />,
      server: phoneInUse,
      press: ["Stop Ada"],
      title: "Stop Ada on Pixel 8?",
      yes: "Stop",
      method: "devices.stopPhone",
      sent: [["p1"]],
    },
  ],
  [
    "stopping who uses a phone, from the inbox",
    {
      ui: <DeviceNoticeActions item={inUse} />,
      server: phoneInUse,
      press: ["Stop"],
      title: "Stop the use of Pixel 8?",
      yes: "Stop",
      method: "devices.stopPhone",
      sent: [["p1"]],
    },
  ],
];

/** One piece of work stops at once: Continue picks it up. */
const STOPS: [string, Pick<Ask, "ui" | "seed" | "server" | "press" | "method" | "sent">][] = [
  [
    "stopping a task's work from its menu",
    {
      ...stop,
      ui: <IssueScreen number={129} />,
      server: running(),
      press: ["More options", "Stop"],
    },
  ],
  [
    "stopping a run in a computer's line",
    {
      ...stopTask,
      ui: inSheet(<QueueSheet machineId="m1" />),
      server: queued(PERSON),
      press: ["Stop"],
    },
  ],
  [
    "stopping work from its card in a message",
    {
      ...stop,
      ui: inMessage(longWork({ agentId: ADA_ID, channelId: ENG_ID })),
      press: ["Stop"],
    },
  ],
  [
    "stopping a task on its screen",
    {
      ...stopTask,
      ui: <TaskScreen runId="r1" />,
      seed: tasks(task({})),
      press: ["Stop task"],
    },
  ],
];

/** Shows `ask` with what it sends written down. */
async function shown(ask: (typeof STOPS)[number][1]) {
  const calls: unknown[][] = [];
  const state = seedState();
  ask.seed?.(state);
  await show(ask.ui, {
    state,
    server: (api) => {
      ask.server?.(api);
      const [area, method] = ask.method.split(".") as [keyof ApiClient, string];
      const part = api[area] as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
      const answer = part[method];
      const send = async (org: unknown, ...args: unknown[]) => {
        calls.push(args);
        return answer?.(org, ...args);
      };
      Object.assign(api, { [area]: { ...part, [method]: send } });
    },
  });
  return calls;
}

test.each(ASKS)("%s asks first, and sends nothing until agreed", async (_, ask) => {
  const calls = await shown(ask);
  for (const name of [...(ask.begins ?? []), ...ask.press]) await press(name);
  expect(on().getByRole("alertdialog").getAttribute("aria-label")).toBe(ask.title);
  if (ask.says) expect(on().getByRole("alertdialog").querySelector("p")?.textContent).toBe(ask.says);
  await press(ask.keep ?? "Cancel");
  expect(calls).toEqual([]);
  for (const name of ask.press) await press(name);
  await press(ask.yes);
  expect(calls).toEqual(ask.sent);
});

test.each(STOPS)("%s stops it at once", async (_, stop) => {
  const calls = await shown(stop);
  for (const name of stop.press) await press(name);
  expect(on().queryByRole("alertdialog")).toBeNull();
  expect(calls).toEqual(stop.sent);
});

test("the switch of a routine an app brought is off for who may not change it", async () => {
  await shown({
    ui: <ConnectRoutineRow item={{ def: { id: "github" } } as ConnectedItem} />,
    server: routineIs({ name: "PRs waiting for review", canManage: false }),
    press: [],
    method: "routines.setActive",
    sent: [],
  });
  expect(controls()).toEqual([expect.stringMatching(/^Tell me which PRs are waiting for review.*\(off\)$/)]);
});

test("a routine that isn't running is paused at once", async () => {
  const calls = await shown({
    ui: <RoutineScreen id="rt" />,
    server: routineIs({ state: "active" }),
    press: [],
    method: "routines.setActive",
    sent: [],
  });
  await press("Active");
  expect(on().queryByRole("alertdialog")).toBeNull();
  expect(calls).toEqual([["rt", false]]);
});

test("agreeing to stop a routine's run that ended meanwhile stops nothing", async () => {
  const run = { id: "run", status: "running", at: AT, summary: "" } as Routine["recentRuns"][number];
  const works = (id: string): Partial<Routine> => ({
    name: "Morning digest",
    state: "running",
    recentRuns: [{ ...run, id }],
  });
  const bubble = <RoutineRunBubble routineRef={{ routineId: "rt", runId: "run" }} />;
  for (const from of ["page", "conversation"]) {
    const state = seedState();
    let now = works("run");
    const { client } = await show(from === "page" ? <RoutineScreen id="rt" /> : bubble, {
      state,
      server: (api) => {
        const { list } = api.routines;
        api.routines.list = async (org) => (await list(org)).map((r) => ({ ...r, ...now, id: "rt" }));
      },
    });
    await press("Stop");
    // The next one is at work already.
    now = {
      ...works("next"),
      recentRuns: [
        { ...run, id: "next" },
        { ...run, status: "reported" },
      ],
    };
    await act(async () => void (await client.invalidateQueries()));
    await settle();
    await press("Stop");
    expect(asked(state, "routines.stop")).toEqual([]);
  }
});

test("nobody takes out the agent or who opened a code session, and only who runs it takes out the others", async () => {
  const offers = async (createdBy: string, permissions: string[]) => {
    const state = seedState();
    meWithRole(state, permissions);
    await show(<PeopleScreen sessionId="s1" />, { state, server: coding({ createdBy }) });
    expect(words()).toContain("Ada");
    return controls().filter((name) => /Take|Leave|Remove/.test(name));
  };
  expect(await offers("u-walter", [])).toEqual(["Remove João from the session", "Remove Atlas from the session"]);
  expect(await offers("u-joao", [])).toEqual([expect.stringContaining("Leave")]);
});
