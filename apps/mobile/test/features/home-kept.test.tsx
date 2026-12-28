import { afterAll, expect, test } from "bun:test";
import { ADA_ID, ATLAS_ID, ENG_ID, GENERAL_ID, saved, seedState, show, silent, words } from "../render";

const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { STORED, writeValue } = await import("../../src/lib/storage");
afterAll(() => writeValue(STORED.homeView, null));

/** A team with its own channel sections and its agents in sectors, and a conversation with each of three. */
function team() {
  const state = seedState();
  state.approvals = [];
  for (const org of state.me?.organizations ?? []) org.chatPrefs = { ...org.chatPrefs, agentList: "sections" };
  state.agentGroups = [
    { id: "g-sales", name: "Sales", agentIds: [ADA_ID] },
    { id: "g-data", name: "Data", agentIds: [ATLAS_ID] },
  ] as typeof state.agentGroups;
  state.sidebarView = {
    agentSort: "workspace",
    pins: null,
    favorites: [`channel:${GENERAL_ID}`],
    sections: [{ id: "s-build", name: "Building", channelIds: [ENG_ID] }],
  };
  const said = (body: string, at: string) => ({ id: at, body, createdAt: at, author: { type: "person", id: "u1" } });
  state.dms = [
    { channelId: "dm-ada", with: { type: "agent", id: ADA_ID, name: "Ada", handle: "ada" } },
    { channelId: "dm-atlas", with: { type: "agent", id: ATLAS_ID, name: "Atlas", handle: "atlas" } },
    { channelId: "dm-joao", with: { type: "person", id: "u-joao", name: "João", handle: null } },
  ].map((dm, i) => ({
    ...dm,
    openedAt: "2026-10-20T10:00:00.000Z",
    lastMessage: said(`Hello ${i}`, `2026-10-2${i}T10:00:00.000Z`),
  })) as typeof state.dms;
  return state;
}

for (const view of [null, "sectors"])
  test(`Conversas opens on what the phone kept, and the server's answer moves nothing (${view ?? "recent"})`, async () => {
    await writeValue(STORED.homeView, view);
    const { client } = await show(<ChatsScreen />, { state: team() });
    const answered = words();
    await saved(client);
    await show(<ChatsScreen />, { kept: true, server: silent });
    expect(words()).toBe(answered);
  });
