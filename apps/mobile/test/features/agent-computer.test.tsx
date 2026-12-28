import { describe, expect, test } from "bun:test";
import {
  type AgentWork,
  ApiError,
  type BrowserHandoff,
  type TaskManagerView,
  type WorkingRun,
} from "@agenteschat/client";
import { fakeBrowserOf, fakeMachinesOf } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  GENERAL_ID,
  phone,
  press,
  seedState,
  show,
  words,
} from "../render";
import { managedTask } from "./fixtures";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");

type Server = NonNullable<NonNullable<Parameters<typeof show>[1]>["server"]>;

/** Ada, with nothing waiting on anybody. */
function quiet(): FakeState {
  const state = seedState();
  state.approvals = [];
  return state;
}

/** Ada checks the invoices in #eng and draws a report: two runs, by the runs and by the task manager. */
function atWork(state: FakeState, also: WorkingRun[] = []): Server {
  const task = managedTask({ agentId: ADA_ID, channelId: ENG_ID, steps: 3 });
  state.taskManager = { tasks: [task], ended: [], activity: {} } satisfies TaskManagerView;
  const run: WorkingRun = { ...task, status: "running", work: null };
  return (api) => {
    if (api.working) api.working.list = async () => [run, ...also];
  };
}

const page = <AgentProfileScreen id={ADA_ID} />;
/** Its computer is there and answers. */
const computer: Server = (api) =>
  void fakeMachinesOf.get(api)?.pair({ id: "m1", name: "Studio", agents: [{ id: ADA_ID, name: "Ada" }] } as never);
/** Its screen runs there, so there is a picture of it; else it can, and there is none. */
const screen =
  (runs: boolean): Server =>
  (api) => {
    computer(api);
    fakeBrowserOf.get(api)?.desktops.set(ADA_ID, { available: true, reason: null, running: runs });
  };
const running = screen(true);
const both =
  (...of: Server[]): Server =>
  (api) => {
    for (const does of of) does(api);
  };

describe("an agent's computer on its page", () => {
  test("at work, its frame opens the computer and the words under it the work", async () => {
    const state = quiet();
    await show(page, { state, server: both(atWork(state), running) });
    expect(controls()).toContain("Computer, live");
    await press("Computer, live");
    expect(phone.opened.at(-1)).toBe(`/computer/${ADA_ID}`);
    await press(/^Ada, now, Check the invoices/);
    expect(phone.opened.at(-1)).toBe("/task-manager/r1");
  });

  test("at work with no screen of its own to show, nothing there says it opens a computer", async () => {
    const state = quiet();
    await show(page, { state, server: both(atWork(state), computer) });
    expect(controls().filter((name) => name.startsWith("Computer"))).toEqual([]);
    expect(controls().some((name) => name.startsWith("Ada, now, Check the invoices"))).toBe(true);
  });

  test("what else it has on now is under it, never the same work twice", async () => {
    const state = quiet();
    const other = { ...managedTask({ runId: "r2", agentId: ADA_ID, channelId: GENERAL_ID, label: "Draw the report" }) };
    other.startedAt = new Date(Date.now() - 60 * 60_000).toISOString();
    other.createdAt = other.startedAt;
    await show(page, { state, server: atWork(state, [{ ...other, status: "running", work: null }]) });
    const said = controls().filter((name) => /Check the invoices|Draw the report/.test(name));
    expect(said).toEqual([expect.stringMatching(/Check the invoices/), expect.stringMatching(/^Draw the report/)]);
  });

  test("what it says it is on is told by its work alone, and by itself where it is on nothing", async () => {
    const status = { by: "self", text: "Checking the invoices", kind: null, subject: null, emoji: null, until: null };
    const says = { agentId: ADA_ID, presence: "online", working: false, activeAt: null, work: null, status };
    const twice = () => controls().filter((name) => name.includes("Checking the invoices"));

    const busy = quiet();
    busy.agentStatuses = [says as never];
    await show(page, { state: busy, server: atWork(busy) });
    expect(twice()).toEqual([expect.stringMatching(/^Ada, now, Checking the invoices/)]);

    const idle = quiet();
    idle.agentStatuses = [
      { ...says, status: { ...status, until: new Date(Date.now() + 3_600_000).toISOString() } } as never,
    ];
    await show(page, { state: idle });
    expect(twice()).toEqual([expect.stringMatching(/^Checking the invoices, Written by Ada/)]);
  });

  test("at rest it sleeps, or its last screen stands there, and it says when the agent last worked", async () => {
    const state = quiet();
    const status = { agentId: ADA_ID, status: null, work: null as AgentWork | null };
    state.agentStatuses = [{ ...status, activeAt: new Date(Date.now() - 3 * 60_000).toISOString() } as never];
    const said = () => controls().find((name) => name.startsWith("Computer"));
    await show(page, { state, server: screen(false) });
    expect(said()).toMatch(/^Computer, Asleep, Last worked /);
    await show(page, { state, server: running });
    expect(said()).toMatch(/^Computer, Available, Last worked /);
  });

  test("asked to do something on its screen, I take it over and it opens; one somebody else took says so", async () => {
    const ask = {
      id: "ask-1",
      agentId: ADA_ID,
      machineId: "m1",
      kind: "ask",
      instructions: "Sign in to the bank",
      status: "pending",
      requestedForUserId: null,
      controllerUserId: null,
      expiresAt: null,
    } as BrowserHandoff;
    const asking: Server = (api) => void fakeBrowserOf.get(api)?.handoffs.set(ask.id, ask);
    const { state } = await show(page, { state: quiet(), server: both(running, asking) });
    expect(words()).toContain("Sign in to the bank");
    await press("Help");
    expect(asked(state, "browser.takeControl").map(([, id]) => id)).toEqual([ask.id]);
    expect(phone.opened).toEqual([`/computer/${ADA_ID}`]);

    await show(page, {
      state: quiet(),
      server: both(running, asking, (api) => {
        api.browser.takeControl = async () => {
          throw new ApiError(409, "conflict", "Taken");
        };
      }),
    });
    await press("Help");
    expect(phone.opened).toEqual([]);
    expect(words()).toContain("Someone else is already helping.");
  });

  test("who may not watch its computer sees only what it is on, and nothing while it is on nothing", async () => {
    const refused: Server = (api) => void fakeBrowserOf.get(api)?.forbidden.add(ADA_ID);
    const state = quiet();
    await show(page, { state, server: both(atWork(state), refused) });
    expect(controls().filter((name) => name.startsWith("Computer"))).toEqual([]);
    await press(/^Ada, now, Check the invoices/);
    expect(phone.opened).toEqual(["/task-manager/r1"]);
    await show(page, { state: quiet(), server: refused });
    expect(controls().some((name) => name.startsWith("Computer"))).toBe(false);
  });
});
