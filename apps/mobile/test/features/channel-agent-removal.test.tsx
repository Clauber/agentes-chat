import { expect, test } from "bun:test";
import { ADA_ID, asked, controls, ENG_ID, meWithRole, ORG_ID, phone, press, seedState, show } from "../render";

const { ChannelAgentScreen, ChannelMembersScreen } = await import("../../src/features/chat/ChannelMembers");

const placer = () => {
  const state = seedState();
  meWithRole(state, ["post"]);
  Object.assign(state.channels.find((c) => c.id === ENG_ID) as object, { createdByUserId: "u-joao" });
  Object.assign(state.agents.find((a) => a.id === ADA_ID) as object, { ownerUserId: "u-joao", canManage: true });
  return state;
};

test("an eligible placer opens channel agent settings and confirms removal without reply or lead rights", async () => {
  const state = placer();
  await show(<ChannelMembersScreen channelId={ENG_ID} />, { state });
  await press(/^Ada/);
  expect(phone.opened.at(-1)).toBe(`/channel-agent?channelId=${ENG_ID}&agentId=${ADA_ID}`);
  await show(<ChannelAgentScreen channelId={ENG_ID} agentId={ADA_ID} />, { state });
  expect(controls()).toContain("Remove from channel");
  expect(controls()).not.toContain("Responsible for the channel");
  expect(controls()).not.toContain("On their own");
  await press("Remove from channel");
  expect(asked(state, "chat.removeMember")).toEqual([]);
  await press("Cancel");
  expect(asked(state, "chat.removeMember")).toEqual([]);
  await press("Remove from channel");
  await press("Remove from channel");
  expect(asked(state, "chat.removeMember")).toEqual([[ORG_ID, ENG_ID, { agentId: ADA_ID }]]);
  expect(state.channelMembers[ENG_ID]?.some((m) => m.id === ADA_ID)).toBe(false);
});

test("owning the agent through a role grants removal but an unrelated member gets no action", async () => {
  const state = placer();
  Object.assign(state.agents.find((a) => a.id === ADA_ID) as object, {
    ownerUserId: null,
    ownerRoleId: "role-makers",
    canManage: false,
  });
  await show(<ChannelAgentScreen channelId={ENG_ID} agentId={ADA_ID} />, { state });
  expect(controls()).toContain("Remove from channel");
  const denied = placer();
  Object.assign(denied.agents.find((a) => a.id === ADA_ID) as object, { canManage: false });
  await show(<ChannelAgentScreen channelId={ENG_ID} agentId={ADA_ID} />, { state: denied });
  expect(controls()).not.toContain("Remove from channel");
});
