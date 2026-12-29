import { afterEach, expect, test } from "bun:test";
import { seedDm } from "../../../web/test/fake-api";
import {
  ADA_ID,
  ATLAS_ID,
  actionsOf,
  asked,
  controls,
  ENG_ID,
  meWithRole,
  phone,
  press,
  pressAction,
  seedState,
  show,
  words,
} from "../render";

const { STORED, writeValueSync } = await import("../../src/lib/storage");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { HomeLayoutPage } = await import("../../src/features/me/HomeLayoutPage");
const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { PickSectorScreen } = await import("../../src/features/channel-sectors/PickSectorScreen");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");
const { ChannelOptions } = await import("../../src/features/chat/sheets");

afterEach(() => writeValueSync(STORED.homeView, "recent"));

/** The seed, with a conversation with Ada and one with Atlas. */
function talking({ ada = 0 } = {}) {
  const state = seedState();
  seedDm(state, { type: "agent", id: ADA_ID }, { unread: ada, body: "The report is ready." });
  seedDm(state, { type: "agent", id: ATLAS_ID }, { body: "The 500 errors are gone." });
  return state;
}
const row = (name: string) => controls().find((c) => c.startsWith(`${name}, `)) ?? "";

test("an agent hidden from the home's row goes, says so once the server has it, and Undo brings them back", async () => {
  const state = talking();
  await show(<ChatsScreen />, { state });
  await pressAction(row("Ada"), "Hide from this list");
  expect(state.sidebarView?.hiddenAgents).toEqual([ADA_ID]);
  expect(row("Ada")).toBe("");
  expect(row("Atlas")).not.toBe("");
  expect(words()).toContain("Hidden from your list. They stay in Team and in search.");
  await press("Undo");
  expect(state.sidebarView?.hiddenAgents).toEqual([]);
  expect(row("Ada")).not.toBe("");
});

test("a hidden agent with something unread is back on the home, where the menu keeps them", async () => {
  const state = talking({ ada: 2 });
  state.sidebarView = { agentSort: "workspace", pins: null, hiddenAgents: [ADA_ID, ATLAS_ID] };
  await show(<ChatsScreen />, { state });
  expect(row("Atlas")).toBe("");
  await pressAction(row("Ada"), "Show in my list");
  expect(state.sidebarView?.hiddenAgents).toEqual([ATLAS_ID]);
});

test("a hidden agent's conversation has the way back in its options", async () => {
  const state = talking();
  state.sidebarView = { agentSort: "workspace", pins: null, hiddenAgents: [ADA_ID] };
  const options = { channelId: `dm-${ADA_ID}`, agentId: ADA_ID, onPins: () => {} };
  await show(
    <SheetHostProvider>
      <ChannelOptions title="Ada" leading={null} {...options} />
    </SheetHostProvider>,
    { state },
  );
  await press("Show in my list");
  expect(state.sidebarView?.hiddenAgents).toEqual([]);
});

test("a hidden agent's page has the way back in its menu, one in sight has nothing to say there", async () => {
  const state = seedState();
  // A request's card has options of its own.
  state.approvals = [];
  state.sidebarView = { agentSort: "workspace", pins: null, hiddenAgents: [ADA_ID] };
  await show(<AgentProfileScreen id={ADA_ID} />, { state });
  await press("More options");
  await press("Show in my list");
  expect(state.sidebarView?.hiddenAgents).toEqual([]);
  await press("More options");
  expect(controls()).not.toContain("Show in my list");
});

test("a copy of an agent is made from the home's row, and its page opens", async () => {
  const state = talking();
  await show(<ChatsScreen />, { state });
  await pressAction(row("Ada"), "Duplicate Ada");
  expect(asked(state, "agents.duplicate").map((args) => args.slice(1))).toEqual([[ADA_ID, "Ada (copy)"]]);
  expect(phone.opened).toEqual([`/agent/${state.agents.at(-1)?.id}`]);
  meWithRole(state, ["post"]);
  await show(<ChatsScreen />, { state });
  expect(actionsOf(row("Ada"))).not.toContain("Duplicate Ada");
});

test("a server from before the hidden list offers no Hide", async () => {
  await show(<ChatsScreen />, {
    state: talking(),
    server: (api) => {
      api.orgs.sidebarView = async () => ({ agentSort: "workspace", pins: null });
    },
  });
  expect(actionsOf(row("Ada"))).toContain("Move to section");
  expect(actionsOf(row("Ada"))).not.toContain("Hide from this list");
});

test("an agent moved into a section of one's own stands there, back on the list if they were off it", async () => {
  const state = talking();
  state.sidebarView = {
    agentSort: "workspace",
    pins: null,
    sections: [{ id: "s1", name: "Launch", channelIds: [ENG_ID] }],
    hiddenAgents: [ADA_ID],
  };
  await show(<PickSectorScreen agentId={ADA_ID} />, { state });
  expect(words()).toContain("Where Ada sits for you");
  await press(/^Launch/);
  expect(state.sidebarView).toMatchObject({
    sections: [{ id: "s1", name: "Launch", channelIds: [ENG_ID, `agent:${ADA_ID}`] }],
    hiddenAgents: [],
  });
  writeValueSync(STORED.homeView, "sectors");
  await show(<ChatsScreen />, { state });
  const said = words();
  expect(said.indexOf("Launch")).toBeLessThan(said.indexOf("Ada"));
  expect(said.indexOf("Ada")).toBeLessThan(said.indexOf("Direct messages"));
});

test("a step in a section passes what isn't in sight", async () => {
  const state = talking();
  const ada = `agent:${ADA_ID}`;
  state.sidebarView = {
    agentSort: "workspace",
    pins: null,
    sections: [{ id: "s1", name: "Launch", channelIds: [ENG_ID, `agent:${ATLAS_ID}`, ada] }],
    hiddenAgents: [ATLAS_ID],
  };
  await show(<PickSectorScreen agentId={ADA_ID} />, { state });
  await press("Move up");
  expect(state.sidebarView?.sections?.[0]?.channelIds).toEqual([ada, `agent:${ATLAS_ID}`, ENG_ID]);
});

test("Customize lists who is off the list, each with the way back", async () => {
  const state = talking();
  state.sidebarView = { agentSort: "workspace", pins: null, hiddenAgents: [ADA_ID] };
  await show(<HomeLayoutPage />, { state });
  expect(words()).toContain("Hidden agents");
  await pressAction("Ada", "Show in my list: Ada");
  expect(asked(state, "orgs.setSidebarView")).toHaveLength(1);
  expect(state.sidebarView?.hiddenAgents).toEqual([]);
  expect(words()).not.toContain("Hidden agents");
});
