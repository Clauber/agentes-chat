import { describe, expect, test } from "bun:test";
import { ApiError, type AppNotification, type BrowserHandoff } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fakeBrowserOf, fakeMachinesOf, seedDm } from "../../../web/test/fake-api";
import { fakeVoiceCalls } from "../../../web/test/fakes/calls";
import { flickDown } from "../native";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  field,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  until,
  words,
} from "../render";
import { approval, notification } from "./fixtures";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { RoutineForm } = await import("../../src/features/routines/RoutineForm");

const page = <AgentProfileScreen id={ADA_ID} />;
const ada = (state: FakeState) => state.agents.find((a) => a.id === ADA_ID) as FakeState["agents"][number];
/** What stands under its name to start something with it, in order. */
const doors = () => controls().filter((name) => ["Chat", "Call", "Task", "Routine"].includes(name));

describe("what one starts with an agent from its page", () => {
  test("a conversation, a call, a task and a routine, each opened for that agent", async () => {
    const state = seedState();
    state.voiceCalls = fakeVoiceCalls({});
    const dm = seedDm(state, { type: "agent", id: ADA_ID });
    // The phone's own calls (`phoneCallsShape`).
    await show(page, { state, server: (api) => void Object.assign(api.calls, { addAgent: () => {} }) });
    expect(doors()).toEqual(["Chat", "Call", "Task", "Routine"]);
    await press("Chat");
    await press("Task");
    await press("Routine");
    expect(phone.opened).toEqual([
      `/chat/${dm}`,
      { pathname: "/issues/new", params: { agent: ADA_ID } },
      { pathname: "/routines/new", params: { agent: ADA_ID } },
    ]);
    await press("Call");
    expect(asked(state, "calls.start").map(([channel]) => channel)).toEqual([dm]);
    // One we already talk in is never asked for.
    expect(asked(state, "dms.open")).toEqual([]);
  });

  test("the first time, the conversation is opened by the server, once, and one it refuses is said", async () => {
    const state = seedState();
    await show(page, { state });
    await press("Chat");
    expect(asked(state, "dms.open")).toEqual([[ORG_ID, { agentId: ADA_ID }]]);
    expect(phone.opened).toEqual([expect.stringMatching(/^\/chat\//)]);
    await show(page, {
      state: seedState(),
      server: (api) => {
        api.dms.open = async () => {
          throw new ApiError(403, "forbidden", "No");
        };
      },
    });
    await press("Chat");
    expect(phone.opened).toEqual([]);
    expect(pressable("Chat")).not.toBeNull();
  });

  test("one that doesn't answer me has none of them: the page says so, with who to ask", async () => {
    const state = seedState();
    meWithRole(state, ["post", "dm_agents"]);
    Object.assign(ada(state), { ownerUserId: "u-joao", audience: { mode: "people", userIds: ["u-rita"] } });
    await show(page, { state });
    expect(doors()).toEqual([]);
    expect(pressable("Ask for access")).not.toBeNull();
  });
});

test("a routine asked on an agent's page is that agent's from the start; one asked elsewhere, the first agent's", async () => {
  await show(<RoutineForm editId={null} forAgent={ATLAS_ID} />, { state: seedState() });
  expect(controls()).toContain("Who does it, Atlas");
  await show(<RoutineForm editId={null} />, { state: seedState() });
  expect(controls()).toContain("Who does it, Ada");
});

describe("what an agent waits on me for, on its page", () => {
  /** What waits on me, said by the inbox. */
  const waits = (kind: AppNotification["kind"], agentId: string, source: Partial<AppNotification["source"]>) =>
    notification({ id: `n-${kind}-${agentId}`, kind, waiting: true, source, actors: [{ type: "agent", id: agentId }] });

  const requests = () => {
    const state = seedState();
    const of = (agentId: string, id: string) =>
      approval({ id, title: id, agentId, channelId: ENG_ID, messageId: `m-${id}`, why: `Why of ${id}.` });
    state.approvals = [of(ADA_ID, "mine"), of(ATLAS_ID, "theirs")];
    state.notifications = state.approvals.map((a) => waits("approval", a.agentId, { approvalId: a.id }));
    return state;
  };

  test("its own requests are answered right there; another agent's aren't its page's", async () => {
    const state = requests();
    await show(page, { state });
    expect(words()).toContain("Why of mine.");
    expect(words()).not.toContain("Why of theirs.");
    await press("Approve");
    expect(asked(state, "approvals.approve").map(([, id]) => id)).toEqual(["mine"]);
    expect(phone.opened).toEqual([]);
    await until(() => expect(words()).not.toContain("Waiting for you"));
  });

  test("so are those of an agent that doesn't answer me", async () => {
    const state = requests();
    meWithRole(state, ["post", "dm_agents"]);
    Object.assign(ada(state), { ownerUserId: "u-joao", audience: { mode: "people", userIds: ["u-rita"] } });
    await show(page, { state });
    expect(words()).toContain("Why of mine.");
  });

  test("the help it asks for on its screen is said once: by its computer, or here where I can't watch that", async () => {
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
    const asking = () => {
      const state = seedState();
      state.approvals = [];
      state.notifications = [waits("browser_handoff", ADA_ID, { agentId: ADA_ID, handoffId: ask.id })];
      return state;
    };
    const waiting = () => words().includes("Waiting for you");
    const computer = (watched: boolean) => (api: Parameters<typeof fakeBrowserOf.get>[0]) => {
      fakeMachinesOf.get(api)?.pair({ id: "m1", name: "Studio", agents: [{ id: ADA_ID, name: "Ada" }] } as never);
      const browser = fakeBrowserOf.get(api);
      browser?.desktops.set(ADA_ID, { available: true, reason: null, running: true });
      browser?.handoffs.set(ask.id, ask);
      if (!watched) browser?.forbidden.add(ADA_ID);
    };
    await show(page, { state: asking(), server: computer(true) });
    expect(pressable("Help")).not.toBe(null);
    expect(waiting()).toBe(false);
    await show(page, { state: asking(), server: computer(false) });
    expect(waiting()).toBe(true);
  });
});

describe("what an agent does, on its page", () => {
  /** Mine to change, or only to read. */
  const team = (may: boolean) => {
    const state = seedState();
    ada(state).instructions = "Checks the code.\nThen tells the team.";
    if (!may) meWithRole(state, ["post", "dm_agents"]);
    return state;
  };
  const DOES = /^What they do, Checks the code/;
  const saved = (state: FakeState) => asked(state, "agents.update").map(([, , patch]) => patch);

  test("who may change it writes it there; one that couldn't be saved stays as it was typed", async () => {
    const state = team(true);
    let refuse = true;
    await show(page, {
      state,
      server: (api) => {
        const update = api.agents.update;
        api.agents.update = async (...input) => {
          if (refuse) throw new ApiError(500, "internal", "Down");
          return update(...input);
        };
      },
    });
    await press(DOES);
    await type("What Ada does", "Checks the bills.");
    await press("Save");
    expect(field("What Ada does").value).toBe("Checks the bills.");
    refuse = false;
    await press("Save");
    expect(saved(state)).toEqual([{ instructions: "Checks the bills." }]);
    expect(controls().some((name) => name.startsWith("What they do, Checks the bills."))).toBe(true);
  });

  test("words flicked away unsaved are there the next time, and can be dropped", async () => {
    await show(page, { state: team(true) });
    const flick = async () => {
      await act(async () => flickDown());
      await settle();
    };
    await press(DOES);
    expect(pressable("Discard")).toBe(null);
    await type("What Ada does", "Half a thou");
    await flick();
    await press(DOES);
    expect(field("What Ada does").value).toBe("Half a thou");
    await press("Discard");
    await press(DOES);
    expect(field("What Ada does").value).toBe("Checks the code.\nThen tells the team.");
  });

  test("who may not change it reads all of it", async () => {
    await show(page, { state: team(false) });
    await press(DOES);
    expect(words()).toContain("Then tells the team.");
    expect(controls()).toEqual(["About What Ada does", "Close"]);
  });
});
