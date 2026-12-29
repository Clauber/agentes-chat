import { expect, test } from "bun:test";
import { type Agent, ApiError, keys } from "@agenteschat/client";
import { PRIVATE_AUDIENCE } from "@agenteschat/client/lib/audience";
import type { QueryClient } from "@tanstack/react-query";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { flickDown } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  type FakeState,
  meWithRole,
  ORG_ID,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  until,
  words,
} from "../render";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { AgentEditScreen } = await import("../../src/features/agents/AgentEditScreen");
const { NewAgentCardScreen } = await import("../../src/features/agents/NewAgentScreen");
const { startNewAgent } = await import("../../src/features/agents/new-agent-flow");

const page = <AgentProfileScreen id={ADA_ID} />;
const BEFORE = { color: "rose", eyes: "round", accessory: "hat" };

function dressed(appearance: unknown = BEFORE) {
  const state = seedState();
  // A request's card has options of its own.
  state.approvals = [];
  Object.assign(state.agents.find((a) => a.id === ADA_ID) ?? {}, { appearance });
  return state;
}
/** What Ada looks like on this phone, whether the server knows it or not. */
const wears = (client: QueryClient) =>
  client.getQueryData<Agent[]>(keys.agents(ORG_ID))?.find((a) => a.id === ADA_ID)?.appearance;
const saves = (state: FakeState) => asked(state, "agents.update").map(([, , input]) => input);
const openLooks = async () => {
  await press("More options");
  await press("Look");
};
const leave = async () => {
  await act(async () => flickDown());
  await settle();
};

test("each look shows on the agent as it is tapped, and only the one it is left with is saved", async () => {
  const state = dressed();
  const { client } = await show(page, { state });
  await openLooks();
  await press("Violet");
  expect(wears(client)).toEqual({ ...BEFORE, color: "violet" });
  await press("Sleepy");
  await press("Crown");
  const left = { color: "violet", eyes: "sleepy", accessory: "crown" };
  expect([wears(client), saves(state)]).toEqual([left, []]);
  await leave();
  await until(() => expect(words()).toContain("Ada has a new look."));
  expect(saves(state)).toEqual([{ appearance: left }]);
  await press("Undo");
  await settle();
  expect([wears(client), saves(state).at(-1)]).toEqual([BEFORE, { appearance: BEFORE }]);
});

test("a look put back as it was saves nothing, and neither does just looking", async () => {
  const state = dressed();
  await show(page, { state });
  await openLooks();
  await press("Violet");
  await press("Rose");
  await leave();
  expect(saves(state)).toEqual([]);
  expect(words()).not.toContain("Ada has a new look.");
});

test("one the server refuses goes back to what it was, and says why", async () => {
  const { client } = await show(page, {
    state: dressed(),
    server: (api) => {
      api.agents.update = async () => {
        throw new ApiError(403, "forbidden", "No");
      };
    },
  });
  await openLooks();
  await press("Teal");
  await leave();
  await until(() => expect(words()).toContain("You don't have permission for this."));
  expect(wears(client)).toEqual(BEFORE);
  expect(words()).not.toContain("Ada has a new look.");
});

test("a color of one's own is the tray's next page, and comes back to the rest with it on", async () => {
  const state = dressed();
  const { client } = await show(page, { state });
  await openLooks();
  await press("Bow");
  await press("Custom");
  await type("Hex code", "#12ab9f");
  await press("Use this color");
  expect(wears(client)).toEqual({ ...BEFORE, accessory: "bow", color: "#12ab9f" });
  await press("Happy");
  await leave();
  await settle();
  expect(saves(state)).toEqual([{ appearance: { color: "#12ab9f", eyes: "happy", accessory: "bow" } }]);
});

test("in the form its looks are tried on in the same tray, and go with everything else the form saves", async () => {
  const state = dressed();
  const { client } = await show(<AgentEditScreen id={ADA_ID} />, { state });
  expect(controls()).toContain("Save (off)");
  await press("Look");
  await press("Violet");
  await press("Crown");
  await leave();
  expect([wears(client), saves(state)]).toEqual([BEFORE, []]);
  await type("Name", "Grace");
  await press("Save");
  await settle();
  expect(saves(state)).toEqual([
    { name: "Grace", handle: "grace", appearance: { ...BEFORE, color: "violet", accessory: "crown" } },
  ]);
});

test("a new agent is made with the look it was left with", async () => {
  startNewAgent({
    what: "Answers customers",
    suggested: "Lia",
    from: null,
    channelId: null,
    accountId: null,
    levels: {},
    mail: {},
    audience: PRIVATE_AUDIENCE,
  });
  const { state } = await show(<NewAgentCardScreen />);
  await press("Look");
  await press("Teal");
  await press("Sleepy");
  await press("Bow");
  await leave();
  await press("Create Lia");
  expect(asked(state, "agents.create").at(-1)?.[1]).toMatchObject({
    appearance: { color: "teal", eyes: "sleepy", accessory: "bow" },
  });
});

test("who may not change it isn't offered its looks", async () => {
  const state = dressed();
  meWithRole(state, ["post", "dm_agents"]);
  await show(page, { state });
  if (pressable("More options")) await press("More options");
  expect(controls()).not.toContain("Look");
});
