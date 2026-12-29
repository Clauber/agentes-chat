import { beforeEach, expect, test } from "bun:test";
import { ApiError, type TaskManagerView, type WorkingRun } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { given } from "../native";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pull,
  seedState,
  settle,
  show,
  toPress,
  until,
  words,
} from "../render";
import { agent, managedTask } from "./fixtures";

const { AgentsScreen } = await import("../../src/features/agents/AgentsScreen");
const { STORED, writeValue } = await import("../../src/lib/storage");

const NINA = "a-nina";
const DM = "dm-ada";
const now = new Date().toISOString();

beforeEach(async () => {
  await writeValue(STORED.agentsOrder, null);
  await writeValue(STORED.agentGroupsCollapsed, null);
});

/** Ada and Atlas in no department, Nina in Sales; nothing waits on anybody. Ada and I have talked. */
function team(): FakeState {
  const state = seedState();
  state.approvals = [];
  const [ada] = state.agents;
  if (ada) state.agents.push({ ...ada, ...agent({ id: NINA, name: "Nina", role: "Sales" }), handle: "nina" });
  state.agentGroups = [{ id: "g1", name: "Sales", agentIds: [NINA] }];
  state.dms = [{ channelId: DM, with: { type: "agent", id: ADA_ID, name: "Ada", handle: "ada" }, openedAt: now }];
  return state;
}

/** Ada checks the invoices in #eng, by the runs and by the task manager. */
const atWork = (state: FakeState) => {
  const task = managedTask({ agentId: ADA_ID, channelId: ENG_ID });
  state.taskManager = { tasks: [task], ended: [], activity: {} } satisfies TaskManagerView;
  const run: WorkingRun = { ...task, status: "running", work: null };
  return (api: Parameters<NonNullable<NonNullable<Parameters<typeof show>[1]>["server"]>>[0]) => {
    if (api.working) api.working.list = async () => [run];
  };
};

/** The agents' rows in order, by name: each says its presence right after it. */
const rows = () =>
  controls().flatMap((said) => {
    const [name, , ...more] = said.split(", ");
    return more.length > 0 && ["Ada", "Atlas", "Lodi", "Nina"].includes(name ?? "") && !said.includes(", now")
      ? [name]
      : [];
  });
/** The face in a row or a card, which takes a finger of its own. */
function faceIn(name: string | RegExp): HTMLElement {
  const face = [...toPress(name).querySelectorAll<HTMLElement>("*")].find((el) => given.get(el)?.onPress);
  if (!face) throw new Error(`no face to press in ${name}`);
  return face;
}
/** Chooses this in the menu at the end of the words over the list. */
async function choose(name: string) {
  await press("Show agents");
  await press(name);
}

test("a press on an agent opens our conversation, the first one too, and one on its face its page", async () => {
  const { state } = await show(<AgentsScreen />, { state: team() });
  await press(/^Ada/);
  expect(phone.opened).toEqual([`/chat/${DM}`]);
  await press(faceIn(/^Atlas/));
  expect(phone.opened.at(-1)).toBe(`/agent/${ATLAS_ID}`);
  expect(asked(state, "dms.open")).toEqual([]);
  await press(/^Atlas/);
  expect(asked(state, "dms.open")).toEqual([[ORG_ID, { agentId: ATLAS_ID }]]);
  expect(phone.opened.at(-1)).toBe(`/chat/${state.dms.at(-1)?.channelId}`);
});

test("who is at work has a card over the list: it opens the work, its face the agent, and past it all that is under way", async () => {
  const state = team();
  await show(<AgentsScreen />, { state, server: atWork(state) });
  const card = /^Ada, now, Check the invoices/;
  await press(card);
  expect(phone.opened.at(-1)).toBe("/task-manager/r1");
  await press(faceIn(card));
  expect(phone.opened.at(-1)).toBe(`/agent/${ADA_ID}`);
  await press("See all, In progress");
  expect(phone.opened.at(-1)).toBe("/task-manager");
  await choose("In progress");
  expect(phone.opened.at(-1)).toBe("/task-manager");
});

test("a server with no task manager shows who is at work and no way into what isn't there", async () => {
  const state = team();
  const server = atWork(state);
  await show(<AgentsScreen />, {
    state,
    server: (api) => {
      server(api);
      if (api.working)
        api.working.taskManager = async () => {
          throw new ApiError(404, "not_found", "Not found");
        };
    },
  });
  await press(/^Ada, now, Check the invoices/);
  expect(phone.opened.at(-1)).toBe(`/chat/${ENG_ID}`);
  expect(controls().filter((name) => name.startsWith("See all"))).toEqual([]);
  await press("Show agents");
  expect(controls()).toEqual(["By department", "By latest conversation", "By name", "Team", "Select"]);
});

test("the words over the list keep who works or who is free, and say when there is nobody", async () => {
  const state = team();
  const server = atWork(state);
  await show(<AgentsScreen />, { state, server });
  expect(rows()).toEqual(["Ada", "Atlas", "Nina"]);
  await press("Working, 1");
  expect(rows()).toEqual(["Ada"]);
  await press("Free");
  expect(rows()).toEqual(["Atlas", "Nina"]);
  await press("All");
  expect(controls()).toContain("Sales");

  state.agents = state.agents.filter((a) => a.id === ADA_ID);
  await show(<AgentsScreen />, { state, server });
  await press("Free");
  expect(words()).toContain("No agent is free right now");
  expect(rows()).toEqual([]);
});

test("the order chosen is still there the next time, and a department folds its agents away", async () => {
  const state = withRightHand(team());
  await show(<AgentsScreen />, { state });
  expect(rows()).toEqual(["Lodi", "Ada", "Atlas", "Nina"]);
  await press("Sales");
  expect(rows()).toEqual(["Lodi", "Ada", "Atlas"]);
  await choose("By name");
  expect(rows()).toEqual(["Lodi", "Ada", "Atlas", "Nina"]);
  await show(<AgentsScreen />, { state });
  expect(controls()).not.toContain("Sales");
  await choose("By department");
  expect([controls().includes("Sales"), rows()]).toEqual([true, ["Lodi", "Ada", "Atlas"]]);
});

test("held, an agent's row or face opens its menu: what I do with it, then what I may change in it", async () => {
  const mine = ["View profile", "Ask for a task", "Add to favorites"];
  const state = withRightHand(team(), { canManage: true });
  await show(<AgentsScreen />, { state });
  const held = async (target: Parameters<typeof press>[0]) => {
    await press(target, { hold: 500 });
    return controls();
  };
  const all = [...mine, "Change AI", "Change department", "Change owner", "Archive agent"];
  expect(await held(/^Atlas/)).toEqual(all);
  await press("Ask for a task");
  expect(phone.opened.at(-1)).toEqual({ pathname: "/issues/new", params: { agent: ATLAS_ID } });
  expect(await held(faceIn(/^Atlas/))).toEqual(all);
  await press("Archive agent");
  expect(words()).toContain("Archive Atlas");

  // The right hand is never a favorite nor put away.
  await show(<AgentsScreen />, { state });
  const lodi = await held(/^Lodi/);
  expect(lodi).toContain("Change AI");
  expect(lodi.filter((name) => /favorites|Archive/.test(name))).toEqual([]);

  // Who may change nothing in it.
  const member = team();
  meWithRole(member, ["post"]);
  for (const a of member.agents) Object.assign(a, { canManage: false, canEdit: false, ownerUserId: "u-joao" });
  await show(<AgentsScreen />, { state: member });
  expect(await held(/^Atlas/)).toEqual(mine);
});

test("several are picked to change together, only the ones I may change, and stay picked after it", async () => {
  const state = team();
  meWithRole(state, ["post"]);
  for (const a of state.agents)
    Object.assign(a, { canManage: a.id !== ATLAS_ID, canEdit: a.id !== ATLAS_ID, ownerUserId: "u-joao" });
  await show(<AgentsScreen />, { state });
  await choose("Select");
  expect(controls().slice(0, 2)).toEqual(["Cancel", "Change (off)"]);
  expect(controls().filter((name) => name.endsWith("(off)"))).toHaveLength(2);
  await press(/^Ada/);
  await press(/^Nina/);
  expect(words()).toContain("2 selected");
  await press("Change");
  expect(controls()).toEqual(["Change AI", "Change department", "Change owner"]);
  await press("Change department");
  await press("No department");
  expect(state.agentGroups?.[0]?.agentIds).toEqual([]);
  expect(words()).toContain("2 selected");
  await press("Cancel");
  expect(words()).not.toContain("selected");
  expect(phone.opened).toEqual([]);
});

test("archived ones are picked to come back together, and one that couldn't stays picked with why", async () => {
  const state = team();
  const gone = (id: string, name: string) => ({
    id,
    name,
    role: "Ops",
    appearance: null,
    deleted: false,
    canManage: true,
  });
  state.former = [gone("a-olga", "Olga"), gone("a-rui", "Rui"), gone("a-teo", "Teo")];
  let refuses = true;
  await show(<AgentsScreen />, {
    state,
    server: (api) => {
      const { unarchive } = api.agents;
      api.agents.unarchive = async (orgId, id) => {
        if (id === "a-rui" && refuses) throw new ApiError(400, "agent.limit", "There is no room for one more.");
        return unarchive(orgId, id);
      };
    },
  });
  await choose("Archived · 3");
  await choose("Select");
  expect(controls().slice(0, 2)).toEqual(["Cancel", "Restore (off)"]);
  await press(/^Olga/);
  await press(/^Rui/);
  await press(/^Teo/);
  await press("Restore");
  expect(words()).toContain("2 agents are back on the team.");
  expect(words()).toContain("1 selected");
  expect(state.former.map((a) => a.name)).toEqual(["Rui"]);
  refuses = false;
  await press("Restore");
  expect(words()).not.toContain("selected");
  expect(state.former).toEqual([]);
  // The team again, nobody picked there.
  expect(rows()).toContain("Ada");
});

test("one alone that couldn't come back says why, and another word over the list ends picking there", async () => {
  const state = team();
  state.former = [{ id: "a-olga", name: "Olga", role: "Ops", appearance: null, deleted: false, canManage: true }];
  await show(<AgentsScreen />, {
    state,
    server: (api) => {
      api.agents.unarchive = async () => {
        throw new ApiError(400, "agent.limit", "There is no room for one more.");
      };
    },
  });
  await choose("Archived · 1");
  await choose("Select");
  await press(/^Olga/);
  await press("Restore");
  expect(words()).toContain("There is no room for one more.");
  expect(words()).toContain("Olga");
  expect(words()).toContain("1 selected");
  await press("All");
  expect(words()).not.toContain("selected");
  expect(rows()).toContain("Ada");
});

test("archived ones let go while they come back are not picked again by an answer that comes late", async () => {
  const state = team();
  state.former = [{ id: "a-olga", name: "Olga", role: "Ops", appearance: null, deleted: false, canManage: true }];
  let letGo = () => {};
  await show(<AgentsScreen />, {
    state,
    server: (api) => {
      api.agents.unarchive = async () => {
        await new Promise<void>((go) => (letGo = go));
        throw new ApiError(400, "agent.limit", "There is no room for one more.");
      };
    },
  });
  await choose("Archived · 1");
  await choose("Select");
  await press(/^Olga/);
  await press("Restore");
  await press("Cancel");
  letGo();
  await settle();
  expect(words()).toContain("There is no room for one more.");
  expect(words()).not.toContain("selected");
});

test("a team that didn't load says so and asks again, never that there is none", async () => {
  const state = team();
  let fails = true;
  await show(<AgentsScreen />, {
    state,
    server: (api) => {
      const list = api.agents.list.bind(api.agents);
      api.agents.list = async (...of) => {
        if (fails) throw new Error("no answer");
        return list(...of);
      };
    },
  });
  expect(words()).not.toContain("Your team of agents lives here");
  expect(rows()).toEqual([]);
  fails = false;
  await press("Try again");
  await until(() => expect(rows()).toEqual(["Ada", "Atlas", "Nina"]));
});

test("a pull reads again who is on the team and who works", async () => {
  const state = team();
  await show(<AgentsScreen />, { state });
  state.agents = state.agents.filter((a) => a.id !== ATLAS_ID);
  await pull();
  await until(() => expect(rows()).toEqual(["Ada", "Nina"]));
});

test("the right hand is on the list once, right after who waits on me", async () => {
  const state = withRightHand(team());
  state.approvals = seedState().approvals.filter((a) => a.agentId === ATLAS_ID);
  await show(<AgentsScreen />, { state });
  expect(rows()).toEqual(["Atlas", "Lodi", "Ada", "Nina"]);
  await press(faceIn(/^Lodi/));
  expect(phone.opened.at(-1)).toBe(`/agent/${LODI_ID}`);
});

test("on a large screen a row, a card's face and a menu open the agent's page beside the list, and nothing is pushed", async () => {
  const state = team();
  await show(<AgentsScreen />, { state, server: atWork(state), width: 1100 });
  const page = () => controls().find((name) => name.startsWith("What they do, "));
  expect(page()).toBe("What they do, Instruções de Ada.");
  await press(/^Atlas, /);
  expect(page()).toBe("What they do, Instruções de Atlas.");
  await press(faceIn(/^Ada, now/));
  expect(page()).toBe("What they do, Instruções de Ada.");
  await press(/^Atlas, /, { hold: 500 });
  await press("View profile");
  expect(page()).toBe("What they do, Instruções de Atlas.");
  expect(phone.opened).toEqual([]);
});
