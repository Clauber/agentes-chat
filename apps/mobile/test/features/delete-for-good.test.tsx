import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import {
  ADA_ID,
  asked,
  controls,
  field,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  show,
  type,
  words,
} from "../render";

const { DeleteAgentScreen } = await import("../../src/features/agents/DeleteAgentScreen");
const { ArchivedChannelsScreen } = await import("../../src/features/chats/ArchivedChannelsScreen");
const { DeleteChannelScreen } = await import("../../src/features/chats/DeleteChannelScreen");
const { DeleteAccountScreen } = await import("../../src/features/me/DeleteAccountScreen");
const { DeleteWorkspaceScreen } = await import("../../src/features/settings/DeleteWorkspaceScreen");

test.each([
  ["the account", <DeleteAccountScreen key="" />],
  ["the workspace", <DeleteWorkspaceScreen key="" />],
] as [string, ReactNode][])(
  "deleting %s: the keyboard stays down over what goes, until the password is tapped",
  async (_, ui) => {
    const state = seedState();
    // A server that sends no email asks for the password, not a code.
    state.authConfig = { passwordReset: false };
    await show(ui, { state });
    expect(field("Your password")).not.toBe(document.activeElement as HTMLInputElement);
  },
);

test("an archived channel is deleted for good by who manages channels, once its name is typed", async () => {
  const state = seedState();
  state.archivedChannels = [
    { id: "c-old", name: "old-launch", topic: "", visibility: "private", archivedAt: "2026-10-01T00:00:00Z" },
  ];
  await show(<ArchivedChannelsScreen />, { state });
  await press("Delete #old-launch");
  expect(phone.opened).toEqual([{ pathname: "/channel-delete", params: { id: "c-old" } }]);

  await show(<DeleteChannelScreen id="c-old" />, { state });
  expect(words()).toContain("Its tasks go too");
  expect(controls()).toContain("Delete channel (off)");
  await type("Type old-launch to confirm", "#Old-Launch");
  await press("Delete channel");
  expect(asked(state, "chat.deleteChannel")).toEqual([[ORG_ID, "c-old", "#Old-Launch"]]);
  expect(words()).toContain("#old-launch was deleted.");

  const member = seedState();
  meWithRole(member, []);
  member.archivedChannels = [
    { id: "c-old", name: "old-launch", topic: "", visibility: "public", archivedAt: "2026-10-01T00:00:00Z" },
  ];
  await show(<ArchivedChannelsScreen />, { state: member });
  expect(words()).toContain("old-launch");
  expect(words() + controls().join()).not.toContain("Delete #old-launch");
});

test("an agent whose own name starts with # is deleted by typing it whole", async () => {
  const state = seedState();
  state.agents = state.agents.map((a) => (a.id === ADA_ID ? { ...a, name: "#1 Support" } : a));
  await show(<DeleteAgentScreen id={ADA_ID} />, { state });
  await type("Type #1 Support to confirm", "1 Support");
  expect(controls()).toContain("Delete (off)");
  await type("Type #1 Support to confirm", "#1 support");
  expect(controls()).toContain("Delete");
});
